//! The contents of `writeFile` operations and the new bytes of edits, sent to the worker as byte streams.

use std::sync::Arc;

use bytes::Bytes;
use fdash_application::ports::{LinkClosed, Logger, ManagedProcess, OutgoingStream};
use fdash_contracts::WriteFileStream;
use fdash_core_api::wire::count_to_dto;
use fdash_domain::{FileContent, JobId, Operation, Plan};

/// The supervisor's side of `writeFile` content (P-13, worker protocol 6): the plan carries only a
/// size and a digest, and the bytes go to the worker on one binary stream per operation, never in a
/// JSON message (principle 15). The streams are opened before `start` so it can name them, and
/// written right after it.
#[derive(Debug)]
pub(super) struct WriteFileContents(Vec<(Box<dyn OutgoingStream>, FileContent)>);

impl WriteFileContents {
    pub(super) fn open(plan: &Plan, process: &dyn ManagedProcess) -> (Self, Vec<WriteFileStream>) {
        let mut contents = Vec::new();
        let mut announced = Vec::new();
        for (index, operation) in plan.operations.iter().enumerate() {
            let content = match operation {
                Operation::WriteFile { content, .. } => content,
                Operation::EditFile(edit) => &edit.content,
                _ => continue,
            };
            let stream = process.open_stream();
            announced.push(WriteFileStream {
                operation_index: count_to_dto(index),
                stream: stream.id().into(),
            });
            contents.push((stream, content.clone()));
        }
        (Self(contents), announced)
    }

    /// Writes every content and ends its stream, beside the supervision: a worker takes the bytes only
    /// as it gets to them. A link that is gone is logged.
    pub(super) fn send(self, logger: Arc<dyn Logger>, job_id: JobId) {
        if self.0.is_empty() {
            return;
        }
        tokio::spawn(async move {
            if let Err(closed) = self.write_all().await {
                logger.warn(
                    "Could not send writeFile content to the worker",
                    [
                        ("jobId", job_id.as_str().into()),
                        ("reason", closed.to_string().into()),
                    ],
                );
            }
        });
    }

    async fn write_all(self) -> Result<(), LinkClosed> {
        for (mut stream, content) in self.0 {
            if !content.is_empty() {
                stream.write(Bytes::copy_from_slice(&content)).await?;
            }
            stream.end().await?;
        }
        Ok(())
    }
}
