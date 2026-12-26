//! A disk that hangs, sleeps, refuses, stores something else, is another device or stops at a rename, for the
//! process tests. Only the feature `disk-faults` compiles it.

use std::borrow::Cow;
use std::ffi::OsStr;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::sync::Once;
use std::time::Duration;
use std::{fs, thread};

use super::awake_disk::DiskUse;
use super::call_stop::CallStop;
use super::rename_stop::{Moment, RenameStop};

/// What the disk below a folder does, given by the parameters of the fixture.
#[derive(Debug)]
pub struct DiskFaults {
    disk: Disk,
    /// The path of a root that says it is on another device.
    apart: Option<PathBuf>,
    stop: Option<RenameStop>,
    call_stop: Option<CallStop>,
}

#[derive(Debug)]
enum Disk {
    Sound,
    /// A call on an item with `hang` in its name never returns while the file `hung` exists.
    Hung {
        dir: String,
        hung: PathBuf,
    },
    /// The first call of the kind `needs` takes `wake`, and so does every other of that kind meanwhile.
    Asleep {
        dir: String,
        needs: Needs,
        wake: Duration,
        awake: Once,
    },
    /// Every call of the kind `needs` fails with `error`.
    Refusing {
        dir: String,
        needs: Needs,
        error: ErrorKind,
    },
    /// Of what is written to a new version of a file, the first byte of every piece is stored as another one.
    Altering {
        dir: String,
    },
}

#[derive(Debug, Clone, Copy)]
enum Needs {
    Metadata,
    Read,
    Write,
}

impl DiskFaults {
    /// Refuses what it does not know: a test must not pass without its fault.
    pub fn new(parameters: impl IntoIterator<Item = (String, String)>) -> Result<Self, String> {
        let mut values = Values::default();
        for (name, value) in parameters {
            values.take(&name, value)?;
        }
        values.faults()
    }

    /// The same disk for a worker that is no job's: it is never held at a call. A cleanup may start late
    /// enough to take the hold meant for the job, which waits for it and would then run to its end.
    #[must_use]
    pub fn without_call_stop(self) -> Self {
        Self {
            call_stop: None,
            ..self
        }
    }

    /// Whether the root at `os_path` is on a device of its own.
    pub(super) fn is_apart(&self, os_path: &Path) -> bool {
        self.apart.as_deref() == Some(os_path)
    }

    /// A call on an item in `folder`, or on `folder` itself when it is listed.
    pub(super) fn meet(&self, disk_use: DiskUse, folder: &Path) {
        if let Some(stop) = &self.call_stop {
            stop.meet();
        }
        let Disk::Asleep {
            dir,
            needs,
            wake,
            awake,
        } = &self.disk
        else {
            return;
        };
        if needs.is(disk_use) && is_below(dir, disk_use, folder) {
            awake.call_once(|| rest(*wake));
        }
    }

    /// The answer to a call that [`DiskFaults::meet`] let pass.
    pub(super) fn refuse(&self, disk_use: DiskUse, folder: &Path) -> io::Result<()> {
        match &self.disk {
            Disk::Refusing { dir, needs, error }
                if needs.is(disk_use) && is_below(dir, disk_use, folder) =>
            {
                Err((*error).into())
            }
            _ => Ok(()),
        }
    }

    /// What the disk stores of `bytes` in a file in `folder`.
    pub(super) fn stored<'b>(&self, folder: &Path, bytes: &'b [u8]) -> Cow<'b, [u8]> {
        match (&self.disk, bytes) {
            (Disk::Altering { dir }, [first, rest @ ..])
                if is_below(dir, DiskUse::Write, folder) =>
            {
                Cow::Owned([&[!first], rest].concat())
            }
            _ => Cow::Borrowed(bytes),
        }
    }

    /// A call on the item at `path`.
    pub(super) fn meet_item(&self, path: &Path) {
        let Disk::Hung { dir, hung } = &self.disk else {
            return;
        };
        let text = path.to_string_lossy();
        if text.starts_with(dir.as_str()) && text.contains("hang") && is_there(hung) {
            loop {
                rest(Duration::from_secs(60));
            }
        }
    }

    /// Makes a rename between items with these names.
    pub(super) fn rename<T>(&self, names: [&OsStr; 2], rename: impl FnOnce() -> T) -> T {
        match &self.stop {
            Some(stop) => stop.rename(names, rename),
            None => rename(),
        }
    }
}

#[derive(Debug, Default)]
struct Values {
    disk: Option<String>,
    dir: Option<String>,
    hung: Option<String>,
    needs: Option<String>,
    wake: Option<String>,
    error: Option<String>,
    apart: Option<String>,
    stop_at: Option<String>,
    stop_after: Option<String>,
    stop_at_call: Option<String>,
    stopped: Option<String>,
}

impl Values {
    fn take(&mut self, name: &str, value: String) -> Result<(), String> {
        let place = match name {
            "disk" => &mut self.disk,
            "dir" => &mut self.dir,
            "hung" => &mut self.hung,
            "needs" => &mut self.needs,
            "wake" => &mut self.wake,
            "error" => &mut self.error,
            "apart" => &mut self.apart,
            "stopAt" => &mut self.stop_at,
            "stopAfter" => &mut self.stop_after,
            "stopAtCall" => &mut self.stop_at_call,
            "stopped" => &mut self.stopped,
            _ => return Err(format!("Unknown disk fault parameter '{name}'")),
        };
        *place = Some(value);
        Ok(())
    }

    fn faults(self) -> Result<DiskFaults, String> {
        let given =
            |value: Option<String>, name| value.ok_or(format!("The disk fault needs '{name}'"));
        let is_held_at_call = self.stop_at_call.is_some();
        let call_stop = match (self.stop_at_call, &self.stopped) {
            (None, _) => None,
            (Some(_), None) => return Err("The disk fault needs 'stopped'".to_owned()),
            (Some(call), Some(stopped)) => {
                let call = call
                    .parse()
                    .map_err(|error| format!("The call to stop at: {error}"))?;
                CallStop::new(call, stopped.into())
            }
        };
        let stop = match (self.stop_at, self.stop_after) {
            (Some(_), _) | (_, Some(_)) if is_held_at_call => {
                return Err("A worker is held only once".to_owned());
            }
            (None, None) if self.stopped.is_some() && !is_held_at_call => {
                return Err("The disk fault 'stopped' needs a name to stop at".to_owned());
            }
            (None, None) => None,
            (Some(name), None) => Some((name, Moment::Before)),
            (None, Some(name)) => Some((name, Moment::After)),
            (Some(_), Some(_)) => return Err("A worker is held only once".to_owned()),
        };
        let stop = match stop {
            None => None,
            Some((name, moment)) => {
                let stopped = given(self.stopped, "stopped")?;
                Some(RenameStop::new(name, moment, stopped.into()))
            }
        };
        let disk = match self.disk.as_deref() {
            None if self.apart.is_some() || stop.is_some() || is_held_at_call => Disk::Sound,
            None => return Err("No disk fault is given".to_owned()),
            Some("hung") => Disk::Hung {
                dir: given(self.dir, "dir")?,
                hung: given(self.hung, "hung")?.into(),
            },
            Some("asleep") => Disk::Asleep {
                dir: given(self.dir, "dir")?,
                needs: Needs::parse(&given(self.needs, "needs")?)?,
                wake: given(self.wake, "wake")?
                    .parse()
                    .map(Duration::from_millis)
                    .map_err(|error| format!("The time to wake up: {error}"))?,
                awake: Once::new(),
            },
            Some("refusing") => Disk::Refusing {
                dir: given(self.dir, "dir")?,
                needs: Needs::parse(&given(self.needs, "needs")?)?,
                error: match given(self.error, "error")?.as_str() {
                    "ENOSPC" => ErrorKind::StorageFull,
                    "EROFS" => ErrorKind::ReadOnlyFilesystem,
                    "EBUSY" => ErrorKind::ResourceBusy,
                    "ETXTBSY" => ErrorKind::ExecutableFileBusy,
                    other => return Err(format!("Unknown error '{other}'")),
                },
            },
            Some("altering") => Disk::Altering {
                dir: given(self.dir, "dir")?,
            },
            Some(other) => return Err(format!("The Rust worker has no disk fault '{other}'")),
        };
        Ok(DiskFaults {
            disk,
            apart: self.apart.map(PathBuf::from),
            stop,
            call_stop,
        })
    }
}

impl Needs {
    fn parse(text: &str) -> Result<Self, String> {
        match text {
            "metadata" => Ok(Self::Metadata),
            "read" => Ok(Self::Read),
            "write" => Ok(Self::Write),
            _ => Err(format!("Unknown kind of call '{text}'")),
        }
    }

    fn is(self, disk_use: DiskUse) -> bool {
        match disk_use {
            DiskUse::Listing | DiskUse::Metadata => matches!(self, Self::Metadata),
            DiskUse::Read => matches!(self, Self::Read),
            DiskUse::Create | DiskUse::Change | DiskUse::Write => matches!(self, Self::Write),
        }
    }
}

/// `dir` may end with the beginning of a name: the items of a folder are then below it, the folder is not.
fn is_below(dir: &str, disk_use: DiskUse, folder: &Path) -> bool {
    folder.to_string_lossy().starts_with(dir)
        || (disk_use != DiskUse::Listing && Path::new(dir).parent() == Some(folder))
}

#[expect(
    clippy::disallowed_methods,
    reason = "a simulated disk holds up the thread that calls it, as a real one does"
)]
pub(super) fn rest(time: Duration) {
    thread::sleep(time);
}

/// False only when it is certainly gone: a held worker must not go on because the question failed.
#[expect(clippy::disallowed_methods, reason = "asks for the switch of a test")]
pub(super) fn is_there(file: &Path) -> bool {
    fs::exists(file).unwrap_or(true)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;
    use std::sync::Arc;

    use fdash_application::ports::{BlockingVfs as _, CancelSource, NewTime};
    use fdash_domain::{EntryName, RootId, VfsPath};

    use super::super::local_vfs::{LocalVfs, LocalVfsOptions};
    use super::super::probes::default_capabilities;
    use super::{DiskFaults, DiskUse, is_below, is_there};
    use crate::system::SystemClock;

    #[test]
    fn a_switch_is_off_only_when_it_is_certainly_gone() {
        let folder = tempfile::tempdir().unwrap();
        assert!(!is_there(&folder.path().join("held")));
        // No system can look for this name, so the question fails.
        assert!(is_there(Path::new("held\0")));
    }

    #[test]
    fn a_worker_that_is_no_jobs_is_not_held_at_a_call() {
        let folder = tempfile::tempdir().unwrap();
        let stopped = folder.path().join("held");
        let given = [("stopAtCall", "1"), ("stopped", stopped.to_str().unwrap())];
        let job = faults(&given).unwrap();
        assert!(job.call_stop.is_some());
        assert!(job.without_call_stop().call_stop.is_none());
    }

    #[test]
    #[expect(
        clippy::disallowed_methods,
        reason = "a test prepares a file and looks at it"
    )]
    fn a_new_version_that_is_not_what_was_written_does_not_take_the_name() {
        for is_altering in [false, true] {
            let folder = tempfile::tempdir().unwrap();
            fs::write(folder.path().join("a.mp3"), "old").unwrap();
            let root = VfsPath::root(RootId::parse("media").unwrap());
            let path = |name| root.child(&EntryName::parse(name).unwrap());
            let vfs = LocalVfs::new(LocalVfsOptions {
                root: root.clone(),
                os_path: folder.path().to_owned(),
                capabilities: default_capabilities(true),
                expected_disk: None,
                clock: Arc::new(SystemClock),
                calls: Arc::default(),
            });
            if is_altering {
                let given = [
                    ("disk", "altering"),
                    ("dir", folder.path().to_str().unwrap()),
                ];
                let faults = Arc::new(faults(&given).unwrap());
                vfs.disk().set_faults(faults, folder.path().to_owned());
            }
            let mut new = vfs.open_to_replace(&path("a.mp3")).unwrap();
            new.begin(&path("partial")).unwrap();
            new.write(b"new ").unwrap();
            new.write(b"content").unwrap();
            let sealed = new.seal(NewTime::At(1), &CancelSource::new().signal());
            let expected = if is_altering {
                let details = sealed.unwrap_err().details.unwrap();
                assert_eq!(details.get("reason"), Some(&"verifyFailed".into()));
                // Also a caller that goes on all the same must not lose the file.
                assert!(new.put_in_place().is_err());
                "old"
            } else {
                assert_eq!(sealed, Ok(Vec::new()));
                new.put_in_place().unwrap();
                "new content"
            };
            assert_eq!(
                fs::read_to_string(folder.path().join("a.mp3")).unwrap(),
                expected
            );
            assert!(!folder.path().join("partial").exists());
        }
    }

    fn faults(parameters: &[(&str, &str)]) -> Result<DiskFaults, String> {
        let owned = parameters.iter().copied();
        DiskFaults::new(owned.map(|(name, value)| (name.to_owned(), value.to_owned())))
    }

    #[test]
    fn refuses_what_it_cannot_do() {
        let asleep = [("disk", "asleep"), ("dir", "/a")];
        let refused: [&[(&str, &str)]; 14] = [
            &[],
            &[("disk", "slow"), ("dir", "/a")],
            &[("disk", "hung"), ("dir", "/a")],
            &[("disk", "altering")],
            &[asleep[0], asleep[1], ("needs", "all"), ("wake", "1")],
            &[asleep[0], asleep[1], ("needs", "read"), ("wake", "x")],
            &[
                ("disk", "refusing"),
                asleep[1],
                ("needs", "read"),
                ("error", "EIO"),
            ],
            &[("apart", "/a"), ("other", "/b")],
            &[("stopAt", "a")],
            &[("stopped", "/held")],
            &[("stopAtCall", "3")],
            &[("stopAtCall", "x"), ("stopped", "/held")],
            &[("stopAtCall", "3"), ("stopAt", "a"), ("stopped", "/held")],
            &[("stopAt", "a"), ("stopAfter", "a"), ("stopped", "/held")],
        ];
        for parameters in refused {
            assert!(faults(parameters).is_err(), "{parameters:?}");
        }
    }

    #[test]
    fn a_refusing_disk_refuses_only_calls_of_its_kind_below_its_folder() {
        let given = [
            ("disk", "refusing"),
            ("dir", "/a"),
            ("needs", "write"),
            ("error", "ENOSPC"),
        ];
        let faults = faults(&given).unwrap();
        let refused = |disk_use, folder| faults.refuse(disk_use, Path::new(folder)).is_err();
        assert!(refused(DiskUse::Create, "/a/b"));
        assert!(!refused(DiskUse::Read, "/a/b"));
        assert!(!refused(DiskUse::Create, "/b"));
    }

    #[test]
    fn only_the_named_root_is_apart() {
        let faults = faults(&[("apart", "/other")]).unwrap();
        assert!(faults.is_apart(Path::new("/other")));
        assert!(!faults.is_apart(Path::new("/media")));
    }

    #[test]
    fn a_name_that_begins_like_the_given_one_is_below_it() {
        let folder = Path::new("/media").join("in");
        let dir = folder.join("f").to_string_lossy().into_owned();
        assert!(is_below(&dir, DiskUse::Metadata, &folder));
        assert!(!is_below(&dir, DiskUse::Listing, &folder));
        assert!(!is_below(&dir, DiskUse::Metadata, Path::new("/media")));
    }
}
