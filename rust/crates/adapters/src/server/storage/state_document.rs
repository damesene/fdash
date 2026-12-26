//! One JSON state file with its version, for a module of the core (ADR-0056).

use std::path::PathBuf;

use fdash_contracts::Wire;

use super::state_file::{StateFile, StateFiles};
use super::versioned_format::VersionedFormat;

/// One JSON state file. Its changes run one after another, and a reader or a crash sees the old or the new content.
/// The errors are texts for a log or for `details.reason`, never a part of the content.
#[derive(Debug)]
pub struct StateDocument {
    path: PathBuf,
    format: &'static VersionedFormat,
    files: StateFiles,
}

impl StateDocument {
    pub fn new(path: PathBuf, format: &'static VersionedFormat) -> Self {
        let files = StateFiles::default();
        Self {
            path,
            format,
            files,
        }
    }

    /// `None` when there is no file.
    pub async fn load<T: Wire + Send + 'static>(&self) -> Result<Option<T>, String> {
        let format = self.format;
        let load = move |file: &StateFile| {
            let raw = file.read();
            Ok(raw.and_then(|raw| raw.map(|raw| format.decode(raw)).transpose()))
        };
        let loaded = self.files.read(self.path.clone(), load).await;
        loaded.unwrap_or_else(|error| Err(error.message))
    }

    pub async fn save<T: Wire + Send + 'static>(&self, value: T) -> Result<(), String> {
        let format = self.format;
        let save = move |file: &StateFile| Ok(file.write(&format.encode(&value)));
        let saved = self.files.change(self.path.clone(), save).await;
        saved.map_or_else(
            |error| Err(error.message),
            |written| written.map_err(str::to_owned),
        )
    }
}
