//! No counterpart: the Node core stores each log line of a job by itself and has no limit for those that wait.

use std::collections::VecDeque;

use fdash_json::JsonObject;

use crate::ports::{Held, JobLogEntry, LogLevel, WorkerLogLine};

/// Most lines of a job that wait to be stored: half of what a job keeps, so that the note about dropped lines is not
/// dropped by the store itself.
const MOST_WAITING: usize = 500;

/// Log lines of a job that are not stored yet. A plugin may write them faster than any disk takes them. Only the
/// newest lines of a job are kept anyway, so the oldest waiting ones give way, and one line says how many.
#[derive(Debug, Default)]
pub(super) struct WaitingLines {
    lines: VecDeque<WorkerLogLine>,
    dropped: u64,
}

impl WaitingLines {
    pub(super) fn push(&mut self, line: WorkerLogLine) {
        self.lines.push_back(line);
        if self.lines.len() > MOST_WAITING {
            self.lines.pop_front();
            self.dropped += 1;
        }
    }

    pub(super) fn is_empty(&self) -> bool {
        self.lines.is_empty()
    }

    /// All of them, in order, behind the line about those that were dropped before them.
    pub(super) fn take(&mut self) -> Vec<WorkerLogLine> {
        let lines = std::mem::take(&mut self.lines);
        let dropped = std::mem::take(&mut self.dropped);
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
}
