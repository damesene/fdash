//! No counterpart: the files of compiled WebAssembly plugins (ADR-0042).

use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use bytes::Bytes;
use fdash_application::ports::PluginHostSpec;
use fdash_os::compiled_plugin::{FileKey, SEAL_BYTES};
use tokio::time::Instant;

use super::CompileFailure;
use crate::plugins::wasm_program::entry_file;
use crate::server::StateFile;
use crate::system::{error_code, run_blocking};

/// A file changed twice within a tick of its file system's clock has the same time after both.
const CLOCK_TICK: Duration = Duration::from_secs(2);

/// What stands under the name of a component.
pub(super) enum Found {
    Nothing,
    Compiled,
    /// Not what this process wrote.
    Changed,
    Unreadable(&'static str),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Stamp {
    length: u64,
    modified: Option<SystemTime>,
}

/// A file as it was when all of it was checked. It need not be read again before it changes; whoever changes it and
/// hides that is found out by the process that loads it.
#[derive(Debug, Clone, Copy)]
pub(super) struct Checked {
    stamp: Stamp,
    first_seen: Instant,
    last: Instant,
}

impl Checked {
    fn proves(self, stamp: Stamp) -> bool {
        self.stamp == stamp && self.last - self.first_seen >= CLOCK_TICK
    }
}

/// Runs file work on a thread for it. Its errors are texts.
async fn on_disk<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let done = run_blocking(move || Ok(work())).await;
    done.map_err(|error| error.message)?
}

#[expect(clippy::disallowed_methods, reason = "runs in run_blocking")]
pub(super) async fn read(plugin: &PluginHostSpec) -> Result<Bytes, CompileFailure> {
    let file = entry_file(&plugin.location, &plugin.server_entry);
    let read = on_disk(move || Ok(std::fs::read(file))).await;
    let component = read.map_err(CompileFailure::Machine)?;
    component.map(Bytes::from).map_err(|error| {
        let why = format!("its file cannot be read ({})", error_code(&error));
        match error.kind() {
            io::ErrorKind::NotFound | io::ErrorKind::IsADirectory => CompileFailure::Component(why),
            _ => CompileFailure::Machine(why),
        }
    })
}

/// Looks at a file, of which `checked` is known. It is never in memory as a whole.
#[expect(clippy::disallowed_methods, reason = "runs in run_blocking")]
pub(super) async fn look(
    file: PathBuf,
    key: FileKey,
    checked: Option<Checked>,
) -> Result<(Found, Option<Checked>), String> {
    let now = Instant::now();
    let look = move || -> io::Result<(Found, Option<Checked>)> {
        let file = std::fs::File::open(file)?;
        let about = file.metadata()?;
        let stamp = Stamp {
            length: about.len(),
            modified: about.modified().ok(),
        };
        if checked.is_some_and(|checked| checked.proves(stamp)) {
            return Ok((Found::Compiled, checked));
        }
        if !key.is_of(file)? {
            return Ok((Found::Changed, None));
        }
        let before = checked.filter(|checked| checked.stamp == stamp);
        let first_seen = before.map_or(now, |checked| checked.first_seen);
        let checked = Checked {
            stamp,
            first_seen,
            last: now,
        };
        Ok((Found::Compiled, Some(checked)))
    };
    on_disk(move || {
        Ok(look().unwrap_or_else(|error| match error.kind() {
            io::ErrorKind::NotFound => (Found::Nothing, None),
            _ => (Found::Unreadable(error_code(&error)), None),
        }))
    })
    .await
}

/// Writes a file whose first `SEAL_BYTES` are free for the seal.
pub(super) async fn write(file: PathBuf, key: FileKey, mut content: Vec<u8>) -> Result<(), String> {
    on_disk(move || {
        if let Some((seal, compiled)) = content.split_at_mut_checked(SEAL_BYTES) {
            seal.copy_from_slice(&key.seal(compiled));
        }
        let written = StateFile::new(file).replace(&content);
        written.map_err(|error| {
            let code = error_code(&error);
            format!("its compiled form cannot be written ({code})")
        })
    })
    .await
}

/// A file that cannot be removed takes only space: without this run's key nothing loads it.
pub(super) async fn empty(folder: PathBuf) {
    let emptied = on_disk(move || {
        remove_files(&folder);
        Ok(())
    });
    drop(emptied.await);
}

#[expect(clippy::disallowed_methods, reason = "runs in run_blocking")]
fn remove_files(folder: &Path) {
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let _kept = std::fs::remove_file(entry.path());
    }
}
