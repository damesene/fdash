//! Runs the async code of a job, whose own threads are blocking (ADR-0040, 17).

use std::thread::{self, JoinHandle};
use std::{fmt, io};

use tokio::runtime::{Builder, Handle};
use tokio::sync::oneshot;

/// Runs the async code that a job shares with the server: the links to its plugin processes, the time
/// limits of their calls, and its mounts. It has a thread of its own; the threads of the job wait for it
/// with [`SandboxRuntime::block_on`]. Only a job that runs plugins starts one.
pub struct SandboxRuntime {
    handle: Handle,
    /// Dropped to end the thread.
    running: Option<oneshot::Sender<()>>,
    thread: Option<JoinHandle<()>>,
}

impl fmt::Debug for SandboxRuntime {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("SandboxRuntime")
            .finish_non_exhaustive()
    }
}

impl SandboxRuntime {
    pub fn start() -> io::Result<Self> {
        let runtime = Builder::new_current_thread().enable_time().build()?;
        let handle = runtime.handle().clone();
        let (running, stopped) = oneshot::channel::<()>();
        let thread = thread::Builder::new()
            .name("plugins".to_owned())
            .spawn(move || {
                // Fails when the sender is dropped, which is what ends it.
                let _stopped = runtime.block_on(stopped);
                // A thread that still serves an ended plugin (a slow read) is not waited for.
                runtime.shutdown_background();
            })?;
        Ok(Self {
            handle,
            running: Some(running),
            thread: Some(thread),
        })
    }

    /// Waits for async code. Panics in async code itself.
    pub fn block_on<F: Future>(&self, future: F) -> F::Output {
        self.handle.block_on(future)
    }

    pub(super) fn handle(&self) -> &Handle {
        &self.handle
    }
}

impl Drop for SandboxRuntime {
    fn drop(&mut self) {
        drop(self.running.take());
        if let Some(thread) = self.thread.take() {
            // It only waits for the end; a panic there has nothing to tell.
            let _ended = thread.join();
        }
    }
}
