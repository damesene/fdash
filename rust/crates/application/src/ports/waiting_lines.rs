//! The log lines of a worker that are not stored yet, limited in number so that a flood of them cannot fill
//! the memory.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use fdash_json::JsonObject;

use super::{Held, JobLogEntry, LogLevel, WorkerLogLine};

/// Most lines of a job that wait to be stored: half of what a job keeps, so that the note about dropped lines is not
/// dropped by the store itself.
const MOST_WAITING: usize = 500;

/// Log lines of a worker that are not stored yet. A plugin may write them faster than any disk takes them. Only
/// the newest lines of a job are kept anyway, so the oldest waiting ones give way, and one line says how many.
/// Copies are the same lines.
#[derive(Debug, Clone, Default)]
pub struct WaitingLines(Arc<Mutex<Waiting>>);

#[derive(Debug, Default)]
struct Waiting {
    lines: VecDeque<WorkerLogLine>,
    dropped: u64,
}

impl WaitingLines {
    /// Answers whether the line is the first that waits: then somebody has to be told that there are lines.
    #[must_use]
    pub fn push(&self, line: WorkerLogLine) -> bool {
        let mut waiting = self.lock();
        waiting.lines.push_back(line);
        if waiting.lines.len() > MOST_WAITING {
            waiting.lines.pop_front();
            waiting.dropped += 1;
        }
        waiting.lines.len() == 1
    }

    /// All of them, in order, behind the line about those that were dropped before them.
    pub fn take(&self) -> Vec<WorkerLogLine> {
        let Waiting { lines, dropped } = std::mem::take(&mut *self.lock());
        let note = lines.front().filter(|_| dropped > 0).map(|first| {
            let message = format!(
                "Log lines dropped, because they came faster than they could be stored: {dropped}"
            );
            WorkerLogLine {
                entry: JobLogEntry {
                    // The store orders by time.
                    ts: first.entry.ts,
                    level: LogLevel::Warn,
                    message: message.into(),
                },
                fields: JsonObject::default(),
                held: Held::default(),
            }
        });
        note.into_iter().chain(lines).collect()
    }

    fn lock(&self) -> MutexGuard<'_, Waiting> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
