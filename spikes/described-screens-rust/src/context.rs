//! What fdash gives a screen: the store, tasks, and work that goes on while the user does.
use std::{cell::RefCell, collections::BTreeMap, pin::Pin, rc::Rc, task::Poll};

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

#[derive(Debug, Clone)]
pub struct Error(pub String);
pub type Result<T> = std::result::Result<T, Error>;

impl<E: std::error::Error> From<E> for Error {
    fn from(error: E) -> Self {
        Self(error.to_string())
    }
}

/// A file in the form the tasks take.
#[derive(Clone, Serialize, Deserialize)]
pub struct File {
    /// Says which file it is, the same text as in TypeScript: for the key of a row and to compare.
    pub key: String,
    pub path: Value,
    #[serde(rename = "displayName")]
    pub display_name: String,
    pub kind: String,
}

/// What the parts of a session share. One thread runs all of it, as in a WebAssembly component.
#[derive(Default)]
pub struct Shared {
    pub kv: BTreeMap<String, Value>,
    pub files: Vec<File>,
    pub calls: Vec<Value>,
    pub answers: BTreeMap<u64, Result<Value>>,
    pub jobs: BTreeMap<String, Value>,
    /// Work that no handler answered.
    pub spawned: Vec<LocalFuture<Result<()>>>,
    pub next_call: u64,
    /// What the screen saved before it was opened again.
    pub saved: Value,
    pub changed: bool,
}
pub type SharedCell = Rc<RefCell<Shared>>;

pub type LocalFuture<T> = Pin<Box<dyn Future<Output = T>>>;
/// Asynchronous work a handler answers: its button is busy until it ends, and shows why it failed.
pub struct Work(pub(crate) LocalFuture<Result<()>>);

/// In a handler, beside `&mut self`. It cannot change the state: the handler has it already.
pub struct Cx<S> {
    pub(crate) work: AsyncCx<S>,
}

impl<S: 'static> Cx<S> {
    pub fn work<F>(&self, run: impl FnOnce(AsyncCx<S>) -> F) -> Work
    where
        F: Future<Output = Result<()>> + 'static,
    {
        Work(Box::pin(run(self.work.clone())))
    }
}

/// In asynchronous work, where the state is only borrowed inside `update`, never while something is awaited.
pub struct AsyncCx<S> {
    pub(crate) state: Rc<RefCell<Option<S>>>,
    pub(crate) shared: SharedCell,
}

impl<S> Clone for AsyncCx<S> {
    fn clone(&self) -> Self {
        Self {
            state: self.state.clone(),
            shared: self.shared.clone(),
        }
    }
}

impl<S: 'static> AsyncCx<S> {
    /// Reads and changes the state; the view is drawn after it.
    pub fn update<T>(&self, change: impl FnOnce(&mut S) -> T) -> T {
        self.shared.borrow_mut().changed = true;
        change(
            self.state
                .borrow_mut()
                .as_mut()
                .expect("the screen is open"),
        )
    }

    pub fn kv(&self) -> Kv {
        Kv(self.shared.clone())
    }

    pub fn files(&self) -> Vec<File> {
        self.shared.borrow().files.clone()
    }

    pub async fn start_task(&self, id: &str, input: Value, title: &str) -> Result<Task> {
        let answer = self
            .call(json!({ "name": "startTask", "taskId": id, "input": input, "title": title }))
            .await?;
        let job = answer["jobId"].as_str().unwrap_or_default().to_owned();
        Ok(Task {
            job,
            title: title.to_owned(),
            shared: self.shared.clone(),
        })
    }

    /// A task of an earlier opening. One that fdash does not know any more has ended with an error that says so.
    pub fn follow_task(&self, job: &str, title: &str) -> Task {
        let id = job.to_owned();
        self.spawn(async move |this| {
            let known = this
                .call(json!({ "name": "followTask", "jobId": id }))
                .await;
            let job = known.unwrap_or_else(|_| {
                let message = "fdash does not know this task any more";
                json!({ "status": "unknown", "error": { "message": message } })
            });
            this.shared.borrow_mut().jobs.entry(id).or_insert(job);
            Ok(())
        });
        Task {
            job: job.to_owned(),
            title: title.to_owned(),
            shared: self.shared.clone(),
        }
    }

    /// What `Screen::saved` answered before the screen was opened again, else `beginning`.
    pub fn saved_or<T: DeserializeOwned>(&self, beginning: T) -> T {
        serde_json::from_value(self.shared.borrow().saved.clone()).unwrap_or(beginning)
    }

    /// Work that goes on by itself, where there is no handler that could answer it: in `open`, what comes after a task that was
    /// followed. When it fails, the reason stands above the screen.
    pub fn spawn<F>(&self, run: impl FnOnce(Self) -> F)
    where
        F: Future<Output = Result<()>> + 'static,
    {
        let work = Box::pin(run(self.clone()));
        self.shared.borrow_mut().spawned.push(work);
    }

    pub async fn run_task(&self, id: &str, input: Value, title: &str) -> Result<()> {
        self.start_task(id, input, title).await?.done().await
    }

    /// Puts the cursor on a file in the other panel.
    pub async fn show_file(&self, path: Value) -> Result<()> {
        self.call(json!({ "name": "showFile", "path": path }))
            .await
            .map(drop)
    }

    pub async fn close(&self) -> Result<()> {
        self.call(json!({ "name": "close" })).await.map(drop)
    }

    async fn call(&self, mut call: Value) -> Result<Value> {
        let id = {
            let mut shared = self.shared.borrow_mut();
            shared.next_call += 1;
            let id = shared.next_call;
            call["id"] = json!(id);
            shared.calls.push(call);
            shared.changed = true;
            id
        };
        std::future::poll_fn(|_| {
            let mut shared = self.shared.borrow_mut();
            let Some(answer) = shared.answers.remove(&id) else {
                return Poll::Pending;
            };
            shared.changed = true;
            Poll::Ready(answer)
        })
        .await
    }
}

/// The plugin's data for this user.
pub struct Kv(SharedCell);

impl Kv {
    pub async fn get<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        turn().await;
        let mut shared = self.0.borrow_mut();
        shared.changed = true;
        Ok(shared
            .kv
            .get(key)
            .cloned()
            .map(serde_json::from_value)
            .transpose()?)
    }

    pub async fn set(&self, key: &str, value: &impl Serialize) -> Result<()> {
        let value = serde_json::to_value(value)?;
        turn().await;
        let mut shared = self.0.borrow_mut();
        shared.changed = true;
        shared.kv.insert(key.to_owned(), value);
        Ok(())
    }
}

/// A call of the host never answers at once.
async fn turn() {
    let mut is_later = false;
    std::future::poll_fn(|_| {
        if std::mem::replace(&mut is_later, true) {
            Poll::Ready(())
        } else {
            Poll::Pending
        }
    })
    .await;
}

/// A task the screen started; it always says how it is now.
#[derive(Clone)]
pub struct Task {
    pub job: String,
    pub title: String,
    shared: SharedCell,
}

impl Task {
    pub fn status(&self) -> String {
        let shared = self.shared.borrow();
        shared
            .jobs
            .get(&self.job)
            .and_then(|job| job["status"].as_str())
            .unwrap_or("queued")
            .to_owned()
    }

    pub fn progress(&self) -> Value {
        let shared = self.shared.borrow();
        shared
            .jobs
            .get(&self.job)
            .map_or(json!({ "itemsDone": 0 }), |job| job["progress"].clone())
    }

    pub fn is_running(&self) -> bool {
        !matches!(
            self.status().as_str(),
            "succeeded" | "failed" | "cancelled" | "interrupted" | "unknown"
        )
    }

    /// Why it gave nothing; empty while it may.
    pub fn error(&self) -> String {
        let status = self.status();
        let shared = self.shared.borrow();
        let error = shared
            .jobs
            .get(&self.job)
            .and_then(|job| job["error"]["message"].as_str());
        let otherwise = match status.as_str() {
            "failed" => "It failed",
            "cancelled" | "interrupted" => "It was cancelled",
            _ => "",
        };
        error.unwrap_or(otherwise).to_owned()
    }

    /// Ends when the task ended well, and fails with the reason when it did not.
    pub async fn done(&self) -> Result<()> {
        std::future::poll_fn(|_| match self.status().as_str() {
            "succeeded" => Poll::Ready(Ok(())),
            "failed" | "cancelled" | "interrupted" | "unknown" => {
                Poll::Ready(Err(Error(self.error())))
            }
            _ => Poll::Pending,
        })
        .await
    }
}
