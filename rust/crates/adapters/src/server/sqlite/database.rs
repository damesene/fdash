//! The connection to a SQLite database, on a thread of its own.

use std::fmt;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;
use std::sync::{Mutex, PoisonError, mpsc};
use std::thread::{Builder, JoinHandle};
use std::time::Duration;

use fdash_domain::{DomainError, DomainErrorCode};
use rusqlite::{Connection, ErrorCode, Transaction, TransactionBehavior};
use tokio::sync::oneshot;

use super::migrations::migrate;

type Work = Box<dyn FnOnce(&mut Connection) + Send>;

/// Why the database could not be used: SQLite's message, which names no OS paths.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SqliteError {
    pub message: String,
    /// What SQLite calls it, when it comes from there.
    code: Option<ErrorCode>,
}

impl SqliteError {
    pub(crate) fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            code: None,
        }
    }

    /// Whether the database, or the disk it is on, takes no changes.
    pub(super) fn is_read_only(&self) -> bool {
        let code = self.code;
        code.is_some_and(|code| matches!(code, ErrorCode::ReadOnly | ErrorCode::PermissionDenied))
    }

    /// The error of a store in this database.
    pub(super) fn into_domain(self, message: &str) -> DomainError {
        let (code, reason) = match self.code {
            Some(ErrorCode::DiskFull) => (DomainErrorCode::NoSpace, self.message),
            Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) => {
                (DomainErrorCode::IoError, "EBUSY".to_owned())
            }
            _ => (DomainErrorCode::IoError, self.message),
        };
        DomainError::new(code, message).with_details([("reason", reason.into())])
    }
}

impl fmt::Display for SqliteError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for SqliteError {}

impl From<rusqlite::Error> for SqliteError {
    fn from(error: rusqlite::Error) -> Self {
        Self {
            message: error.to_string(),
            code: error.sqlite_error_code(),
        }
    }
}

/// A SQLite connection configured for fdash: WAL journal, a busy timeout, foreign keys and
/// `synchronous=NORMAL` (safe with WAL, much faster than FULL). Only the server process opens the
/// database (single writer).
///
/// One thread owns the connection and does what it is given in order, so no caller waits for the disk
/// on a thread that serves requests. Work that was given is done even when its caller goes away.
#[derive(Debug)]
pub struct SqliteDatabase {
    /// `None` once closed.
    owner: Mutex<Option<Owner>>,
}

#[derive(Debug)]
struct Owner {
    work: mpsc::Sender<Work>,
    thread: JoinHandle<()>,
}

impl SqliteDatabase {
    /// Opens `fdash.db` and brings its schema to the latest version; a database newer than this build is
    /// refused. It blocks: startup code.
    pub fn open(file: &Path) -> Result<Self, SqliteError> {
        let mut connection = connect(file)?;
        migrate(&mut connection)?;
        Self::with(connection)
    }

    /// Gives `connection` a thread of its own.
    pub(crate) fn with(connection: Connection) -> Result<Self, SqliteError> {
        let (work, given) = mpsc::channel();
        let thread = Builder::new()
            .name("sqlite".to_owned())
            .spawn(move || serve(connection, &given))
            .map_err(|error| SqliteError::new(error.to_string()))?;
        Ok(Self {
            owner: Mutex::new(Some(Owner { work, thread })),
        })
    }

    /// Runs `work` on the thread of the database, after what was given before.
    pub(crate) async fn run<T: Send + 'static>(
        &self,
        work: impl FnOnce(&mut Connection) -> rusqlite::Result<T> + Send + 'static,
    ) -> Result<T, SqliteError> {
        let (answer, answered) = oneshot::channel();
        let work: Work = Box::new(move |connection| {
            // The caller may have gone away.
            let _ = answer.send(work(connection));
        });
        if !self.give(work) {
            return Err(SqliteError::new("the database is closed"));
        }
        match answered.await {
            Ok(result) => Ok(result?),
            Err(_) => Err(SqliteError::new("the work on the database failed")),
        }
    }

    /// Whether the thread still takes work.
    fn give(&self, work: Work) -> bool {
        let owner = self.owner.lock().unwrap_or_else(PoisonError::into_inner);
        owner
            .as_ref()
            .is_some_and(|owner| owner.work.send(work).is_ok())
    }

    /// [`SqliteDatabase::run`] in a transaction: committed when `work` succeeds, else rolled back.
    pub(crate) async fn transaction<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Transaction<'_>) -> rusqlite::Result<T> + Send + 'static,
    ) -> Result<T, SqliteError> {
        self.run(move |connection| in_transaction(connection, work))
            .await
    }

    /// [`SqliteDatabase::transaction`] that is on the disk when this answers, so no power cut undoes it.
    pub(crate) async fn lasting_transaction<T: Send + 'static>(
        &self,
        work: impl FnOnce(&Transaction<'_>) -> rusqlite::Result<T> + Send + 'static,
    ) -> Result<T, SqliteError> {
        self.run(move |connection| {
            connection.pragma_update(None, "synchronous", "FULL")?;
            let done = in_transaction(connection, work);
            connection.pragma_update(None, "synchronous", "NORMAL")?;
            done
        })
        .await
    }

    /// Ends what was given and closes the file. It blocks: shutdown code.
    pub fn close(&self) {
        let owner = self
            .owner
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        if let Some(Owner { work, thread }) = owner {
            drop(work);
            // The thread catches panics of the work, so there is none to pass on.
            let _ = thread.join();
        }
    }
}

/// A connection with the settings of fdash.
pub(crate) fn connect(file: &Path) -> rusqlite::Result<Connection> {
    let connection = Connection::open(file)?;
    connection.busy_timeout(Duration::from_secs(5))?;
    connection.execute_batch(
        "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;",
    )?;
    Ok(connection)
}

pub(super) fn in_transaction<T>(
    connection: &mut Connection,
    work: impl FnOnce(&Transaction<'_>) -> rusqlite::Result<T>,
) -> rusqlite::Result<T> {
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let result = work(&transaction)?;
    transaction.commit()?;
    Ok(result)
}

fn serve(mut connection: Connection, given: &mpsc::Receiver<Work>) {
    while let Ok(work) = given.recv() {
        // A panic drops the answer, which its caller sees; a transaction it was in is rolled back.
        let _ = catch_unwind(AssertUnwindSafe(|| work(&mut connection)));
    }
}

#[cfg(test)]
mod tests {
    use std::task::{Context, Waker};

    use rusqlite::Connection;

    use super::{SqliteDatabase, SqliteError, connect};

    fn run<T>(case: impl Future<Output = T>) -> T {
        let runtime = tokio::runtime::Builder::new_current_thread().build();
        runtime.unwrap().block_on(case)
    }

    fn pragma(connection: &Connection, name: &str) -> String {
        let value = connection
            .pragma_query_value(None, name, |row| row.get::<_, rusqlite::types::Value>(0));
        match value.unwrap() {
            rusqlite::types::Value::Integer(number) => number.to_string(),
            rusqlite::types::Value::Text(text) => text,
            other => panic!("{other:?}"),
        }
    }

    fn numbers() -> (tempfile::TempDir, SqliteDatabase) {
        let folder = tempfile::tempdir().unwrap();
        let connection = connect(&folder.path().join("test.db")).unwrap();
        connection
            .execute_batch("CREATE TABLE numbers (n INTEGER)")
            .unwrap();
        (folder, SqliteDatabase::with(connection).unwrap())
    }

    async fn count(database: &SqliteDatabase) -> Result<i64, SqliteError> {
        let count = "SELECT COUNT(*) FROM numbers";
        database
            .run(move |connection| connection.query_row(count, [], |row| row.get(0)))
            .await
    }

    #[test]
    fn it_opens_in_wal_mode_with_foreign_keys_and_a_busy_timeout() {
        let folder = tempfile::tempdir().unwrap();
        let connection = connect(&folder.path().join("fdash.db")).unwrap();
        let names = [
            "journal_mode",
            "foreign_keys",
            "busy_timeout",
            "synchronous",
        ];
        let values = names.map(|name| pragma(&connection, name));
        assert_eq!(values, ["wal", "1", "5000", "1"]);
    }

    #[test]
    fn a_transaction_that_fails_or_panics_is_rolled_back_and_the_thread_goes_on() {
        let (_folder, database) = numbers();
        run(async {
            let failed = database.transaction(|transaction| {
                transaction.execute("INSERT INTO numbers VALUES (1)", [])?;
                transaction.execute("INSERT INTO nowhere VALUES (1)", [])
            });
            let message = failed.await.unwrap_err().to_string();
            assert!(message.contains("no such table: nowhere"), "{message}");
            let panicked = database.transaction(|transaction| -> rusqlite::Result<()> {
                transaction.execute("INSERT INTO numbers VALUES (1)", [])?;
                panic!("boom")
            });
            assert!(panicked.await.is_err());
            assert_eq!(count(&database).await, Ok(0));
        });
    }

    #[test]
    fn a_closed_database_did_what_it_was_given_and_refuses_more() {
        let (folder, database) = numbers();
        run(async {
            let insert = |connection: &mut Connection| {
                connection.execute("INSERT INTO numbers VALUES (1)", [])
            };
            let mut given = Box::pin(database.run(insert));
            // Given, and the caller goes away.
            let _ = given.as_mut().poll(&mut Context::from_waker(Waker::noop()));
            drop(given);
            database.close();
            assert_eq!(
                count(&database).await.unwrap_err().message,
                "the database is closed"
            );
        });
        let connection = connect(&folder.path().join("test.db")).unwrap();
        let count = connection.query_row("SELECT COUNT(*) FROM numbers", [], |row| row.get(0));
        assert_eq!(count, Ok(1));
    }
}
