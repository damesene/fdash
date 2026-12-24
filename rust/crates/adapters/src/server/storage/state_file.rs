//! Counterpart of `packages/adapters-node/src/storage/atomic-json-file.ts` and of the queues of the
//! repositories.

// Every function here runs on a thread for such work: `StateFiles` calls them in `run_blocking`.
#![expect(
    clippy::disallowed_methods,
    reason = "implements the storage ports; runs in run_blocking"
)]

use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, ErrorKind, Write as _};
use std::path::{Path, PathBuf};
use std::process;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use fdash_domain::DomainError;
use fdash_json::Json;

use super::pretty_json::pretty_json;
use crate::system::{error_code, rename_with_retry, run_blocking};

/// The JSON files of one repository. Changes of one file run one after another, so a revision check and
/// the write it guards cannot interleave with another change. Only the server process writes state
/// files (principle 5), so no lock between processes is needed.
#[derive(Debug, Default)]
pub(super) struct StateFiles {
    /// One for each file that was changed; there are as many as users and plugins with stored data.
    queues: Mutex<HashMap<PathBuf, Arc<tokio::sync::Mutex<()>>>>,
    /// Counts writes, for the names of temporary files.
    writes: Arc<AtomicU64>,
}

impl StateFiles {
    /// Looks at a file. Writes are atomic, so it does not wait for one.
    pub(super) async fn read<T: Send + 'static>(
        &self,
        path: PathBuf,
        read: impl FnOnce(&StateFile) -> Result<T, DomainError> + Send + 'static,
    ) -> Result<T, DomainError> {
        let file = self.file(path);
        run_blocking(move || read(&file)).await
    }

    /// Runs `change` after the previous change of the same file. A change that began ends, even when
    /// its caller is gone.
    pub(super) async fn change<T: Send + 'static>(
        &self,
        path: PathBuf,
        change: impl FnOnce(&StateFile) -> Result<T, DomainError> + Send + 'static,
    ) -> Result<T, DomainError> {
        let queue = {
            let mut queues = self.queues.lock().unwrap_or_else(PoisonError::into_inner);
            Arc::clone(queues.entry(path.clone()).or_default())
        };
        let turn = queue.lock_owned().await;
        let file = self.file(path);
        run_blocking(move || {
            let changed = change(&file);
            drop(turn);
            changed
        })
        .await
    }

    fn file(&self, path: PathBuf) -> StateFile {
        let writes = Arc::clone(&self.writes);
        StateFile { path, writes }
    }
}

/// One JSON file. Its methods block. Their errors are texts for `details.reason`: a code, or what is
/// wrong with the content, never a path or a part of the content.
#[derive(Debug)]
pub(crate) struct StateFile {
    path: PathBuf,
    writes: Arc<AtomicU64>,
}

impl StateFile {
    /// A file with one writer, which needs no queue.
    pub(crate) fn new(path: PathBuf) -> Self {
        let writes = Arc::default();
        Self { path, writes }
    }

    /// The file's JSON, `None` when there is no file. The error of an invalid file names the file and
    /// the position, never the text around it, which can be part of a stored secret (M5-28).
    pub(crate) fn read(&self) -> Result<Option<Json>, String> {
        let bytes = match fs::read(&self.path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
            // Windows refuses to open a folder as a file.
            Err(_) if self.path.is_dir() => return Err("EISDIR".to_owned()),
            Err(error) => return Err(error_code(&error).to_owned()),
        };
        match Json::parse(&String::from_utf8_lossy(&bytes)) {
            Ok(value) => Ok(Some(value)),
            Err(error) => {
                let name = self.name().to_string_lossy().into_owned();
                let at = error.offset;
                Err(format!("{name} is not valid JSON at position {at}"))
            }
        }
    }

    /// Writes the file so that readers and a crash see the old or the new content, never a mix: the
    /// data goes to a temporary file in the same folder, is flushed to disk, renamed over the target,
    /// and the folder is flushed so that the rename survives a power loss.
    pub(crate) fn write(&self, value: &Json) -> Result<(), &'static str> {
        self.replace(format!("{}\n", pretty_json(value)).as_bytes())
            .map_err(|error| error_code(&error))
    }

    /// Renames the file to its name with `.old`, which replaces an earlier one.
    pub(super) fn move_aside(&self) -> Result<(), &'static str> {
        let mut aside = self.name();
        aside.push(".old");
        rename_with_retry(&self.path, &self.path.with_file_name(aside))
            .map_err(|error| error_code(&error))
    }

    /// [`Self::write`] for a file that is not JSON.
    pub(crate) fn replace(&self, content: &[u8]) -> io::Result<()> {
        let folder = self.path.parent().unwrap_or(Path::new("."));
        create_private_folder(folder)?;
        let number = self.writes.fetch_add(1, Ordering::Relaxed) + 1;
        let mut name = OsString::from(".");
        name.push(self.name());
        name.push(format!(".{}-{number}.tmp", process::id()));
        let temporary = folder.join(name);
        let written = write_new(&temporary, content)
            // Over a file another process reads, Windows refuses the rename for a moment (W5).
            .and_then(|()| rename_with_retry(&temporary, &self.path));
        if written.is_err() {
            // What went wrong is the write; a file that stays behind is overwritten by nobody.
            drop(fs::remove_file(&temporary));
        }
        written.inspect(|()| sync_folder(folder))
    }

    fn name(&self) -> OsString {
        self.path.file_name().unwrap_or_default().to_owned()
    }
}

/// The names in a folder, sorted; `None` when there is no such folder.
pub(super) fn names_in(folder: &Path) -> Result<Option<Vec<String>>, &'static str> {
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error_code(&error)),
    };
    let mut names = Vec::new();
    for entry in entries {
        let name = entry.map_err(|error| error_code(&error))?.file_name();
        // The names fdash gives are ASCII; any other name is none of them in this form either.
        names.push(name.to_string_lossy().into_owned());
    }
    names.sort();
    Ok(Some(names))
}

/// The state may hold secrets of plugins, so only fdash's own user reads it.
fn create_private_folder(folder: &Path) -> io::Result<()> {
    let mut builder = DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(folder)
}

fn write_new(path: &Path, content: &[u8]) -> io::Result<()> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(path)?;
    file.write_all(content)?;
    file.sync_all()
}

/// Flushes a folder so that a rename in it survives a power loss. Some file systems, and Windows,
/// cannot open or flush a folder; the rename is still atomic there, so that is no error (W4).
fn sync_folder(folder: &Path) {
    drop(File::open(folder).and_then(|folder| folder.sync_all()));
}
