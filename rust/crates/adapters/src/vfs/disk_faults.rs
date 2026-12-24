//! Counterpart of `apps/worker/src/test-support/disk-fixture.ts`: a disk that hangs, sleeps or is another
//! device, for the process tests. Only the feature `disk-faults` compiles it.

use std::path::{Path, PathBuf};
use std::sync::Once;
use std::thread;
use std::time::Duration;

use super::awake_disk::DiskUse;

/// What the disk below a folder does, given by the parameters of the fixture.
#[derive(Debug)]
pub struct DiskFaults {
    disk: Disk,
    /// The path of a root that says it is on another device.
    apart: Option<PathBuf>,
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

    /// Whether the root at `os_path` is on a device of its own.
    pub(super) fn is_apart(&self, os_path: &Path) -> bool {
        self.apart.as_deref() == Some(os_path)
    }

    /// A call on an item in `folder`, or on `folder` itself when it is listed.
    pub(super) fn meet(&self, disk_use: DiskUse, folder: &Path) {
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
}

#[derive(Debug, Default)]
struct Values {
    disk: Option<String>,
    dir: Option<String>,
    hung: Option<String>,
    needs: Option<String>,
    wake: Option<String>,
    apart: Option<String>,
}

impl Values {
    fn take(&mut self, name: &str, value: String) -> Result<(), String> {
        let place = match name {
            "disk" => &mut self.disk,
            "dir" => &mut self.dir,
            "hung" => &mut self.hung,
            "needs" => &mut self.needs,
            "wake" => &mut self.wake,
            "apart" => &mut self.apart,
            _ => return Err(format!("Unknown disk fault parameter '{name}'")),
        };
        *place = Some(value);
        Ok(())
    }

    fn faults(self) -> Result<DiskFaults, String> {
        let given =
            |value: Option<String>, name| value.ok_or(format!("The disk fault needs '{name}'"));
        let disk = match self.disk.as_deref() {
            None if self.apart.is_some() => Disk::Sound,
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
            Some(other) => return Err(format!("The Rust worker has no disk fault '{other}'")),
        };
        Ok(DiskFaults {
            disk,
            apart: self.apart.map(PathBuf::from),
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
fn rest(time: Duration) {
    thread::sleep(time);
}

#[expect(clippy::disallowed_methods, reason = "asks for the switch of a test")]
fn is_there(file: &Path) -> bool {
    std::fs::exists(file).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{DiskFaults, DiskUse, is_below};

    fn faults(parameters: &[(&str, &str)]) -> Result<DiskFaults, String> {
        let owned = parameters.iter().copied();
        DiskFaults::new(owned.map(|(name, value)| (name.to_owned(), value.to_owned())))
    }

    #[test]
    fn refuses_what_it_cannot_do() {
        let asleep = [("disk", "asleep"), ("dir", "/a")];
        let refused: [&[(&str, &str)]; 6] = [
            &[],
            &[("disk", "slow"), ("dir", "/a")],
            &[("disk", "hung"), ("dir", "/a")],
            &[asleep[0], asleep[1], ("needs", "all"), ("wake", "1")],
            &[asleep[0], asleep[1], ("needs", "read"), ("wake", "x")],
            &[("apart", "/a"), ("other", "/b")],
        ];
        for parameters in refused {
            assert!(faults(parameters).is_err(), "{parameters:?}");
        }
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
