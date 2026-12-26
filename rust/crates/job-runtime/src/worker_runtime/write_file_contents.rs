//! Receives the contents of `writeFile` operations, and the new bytes of those that change a file.

use std::collections::HashMap;

use fdash_application::ports::IncomingStream;
use fdash_contracts::{OperationDto, WorkerJobPlan};
use fdash_core_api::wire::{WriteFileContents, count_to_dto};
use fdash_domain::{DomainError, DomainErrorCode, FileContent};

/// Claims an incoming binary stream by id; `None` when it never arrives (link gone).
type TakeStream<'a> = &'a dyn Fn(u64) -> Option<Box<dyn IncomingStream>>;

/// The `writeFile` contents of a plan job (P-13, worker protocol 6): the plan names each one's size and
/// digest, the bytes come on the binary streams `writeFileStreams` names, one per `writeFile` operation. A
/// content longer than announced (of an edit: than its new bytes) is refused while it arrives; `plan_from_dto` checks the size and
/// digest of what was received.
pub(super) fn receive_write_file_contents(
    job: &WorkerJobPlan,
    take: TakeStream<'_>,
) -> Result<WriteFileContents, DomainError> {
    let by_index: HashMap<u64, u64> = job
        .write_file_streams
        .iter()
        .map(|entry| (entry.operation_index, entry.stream))
        .collect();
    let operations = job.plan.operations.iter().enumerate();
    let expected: Vec<_> = operations
        .filter_map(|(index, operation)| match operation {
            OperationDto::WriteFile(write) => {
                let edit = write.edit.as_ref();
                Some((index, edit.map_or(write.size, |edit| edit.new_bytes)))
            }
            _ => None,
        })
        .collect();
    if by_index.len() != job.write_file_streams.len() || by_index.len() != expected.len() {
        return Err(refused("The writeFile streams do not match the plan"));
    }
    let content = |(index, size): (usize, u64)| {
        let id = by_index
            .get(&count_to_dto(index))
            .ok_or_else(|| refused("A writeFile operation has no content stream"))?;
        let stream = take(*id).ok_or_else(|| lost(None))?;
        Ok((index, read_content(stream, size)?))
    };
    expected.into_iter().map(content).collect()
}

fn read_content(
    mut stream: Box<dyn IncomingStream>,
    size: u64,
) -> Result<FileContent, DomainError> {
    let size = usize::try_from(size).map_err(|_| refused(TOO_LONG))?;
    let mut content = Vec::new();
    while let Some(chunk) = stream.next_blocking() {
        let chunk = chunk.map_err(|error| lost(Some(error.to_string())))?;
        if chunk.len() > size - content.len() {
            return Err(refused(TOO_LONG));
        }
        content.extend_from_slice(&chunk);
    }
    Ok(FileContent::new(content))
}

const TOO_LONG: &str = "The content of a writeFile operation is too long";

fn refused(message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::ProtocolError, message)
}

fn lost(reason: Option<String>) -> DomainError {
    let message = "The content of a writeFile operation did not arrive";
    let error = DomainError::new(DomainErrorCode::IoError, message);
    match reason {
        Some(reason) => error.with_details([("reason", reason.into())]),
        None => error,
    }
}
