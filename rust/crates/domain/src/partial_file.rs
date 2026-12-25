//! The names of the temporary files of jobs and uploads, and where they may lie.

use crate::entry_name::EntryName;
use crate::ids::{JobId, is_opaque};
use crate::operation::OutputKind;
use crate::vfs_path::VfsPath;

const PREFIX: &str = ".fdash-partial-";
const UPLOAD_PREFIX: &str = ".fdash-upload-";

/// Name of the temporary file a step writes before renaming it into place (brief 7.5). A plugin
/// operation step writes several outputs; each gets its own `part` number.
pub fn partial_file_name(job_id: &JobId, seq: u64, part: Option<u64>) -> EntryName {
    let part = part.map_or_else(String::new, |part| format!("-{part}"));
    EntryName::from_valid(format!("{PREFIX}{job_id}-{seq}{part}").into_bytes())
}

/// True when `path` names a temporary file of job `job_id`. The supervisor deletes an announced
/// temporary file only when this holds, so a worker cannot make the server delete anything else.
pub fn is_partial_file_for(path: &VfsPath, job_id: &JobId) -> bool {
    let is_number = |text: &str| !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit());
    path.name()
        .and_then(EntryName::as_str)
        .and_then(|name| {
            name.strip_prefix(PREFIX)?
                .strip_prefix(job_id.as_str())?
                .strip_prefix('-')
        })
        .is_some_and(|numbers| match numbers.split_once('-') {
            Some((seq, part)) => is_number(seq) && is_number(part),
            None => is_number(numbers),
        })
}

/// Where a step may put a partial file (the supervisor deletes announced partial files by this
/// rule): in the target's directory for a copy or a file output, anywhere below a directory output.
pub fn is_partial_location_allowed(partial: &VfsPath, target: &VfsPath, kind: OutputKind) -> bool {
    partial.parent().is_some_and(|directory| match kind {
        OutputKind::Directory => target.contains(&directory),
        OutputKind::File => target.parent() == Some(directory),
    })
}

/// Name of the temporary file an upload writes before renaming it into place (`id` from
/// `IdGenerator`).
pub fn upload_temp_file_name(id: &str) -> String {
    format!("{UPLOAD_PREFIX}{id}")
}

/// True when `name` is exactly an upload's temporary file name (`.fdash-upload-<id>`, the id made of
/// letters, digits, `-` and `_`). Leftovers of uploads cut off by a crash are removed only when this
/// holds, so no other file is ever touched.
pub fn is_upload_temp_file_name(name: &str) -> bool {
    name.strip_prefix(UPLOAD_PREFIX).is_some_and(is_opaque)
}
