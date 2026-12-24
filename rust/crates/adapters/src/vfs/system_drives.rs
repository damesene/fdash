//! No counterpart: the drives of this machine (ADR-0044).

use std::collections::HashMap;
use std::fmt;
use std::io;
use std::iter;
use std::path::{Component, Path, PathBuf, Prefix};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use async_trait::async_trait;
use fdash_application::ports::{Drive, DrivePlace, Drives, Volume};
use fdash_domain::{DomainError, RootId};
use futures_util::future::join_all;
use tokio::task::JoinHandle;
use tokio::time::timeout;

use crate::system::run_blocking;

/// How long the drives may take to say what is on them, all together.
const ANSWER_LIMIT: Duration = Duration::from_secs(1);

/// The ids of the drives there are; asks no drive.
type Connected = Box<dyn Fn() -> Vec<RootId> + Send + Sync>;
/// Asks what is on the drive at a path; none when nothing is in it.
type Ask = Arc<dyn Fn(&Path) -> io::Result<Option<Volume>> + Send + Sync>;

/// Asks the system for its drives, and each drive on a thread of its own what is on it. A drive that
/// hangs is not asked again before it answered, and one that was late is not waited for again while it is there.
pub struct SystemDrives {
    places: Vec<DrivePlace>,
    connected: Connected,
    ask: Ask,
    known: Arc<Mutex<HashMap<RootId, Known>>>,
}

#[derive(Debug, Default)]
struct Known {
    answer: Answer,
    is_asked: bool,
    /// It kept a listing waiting once. From then on its last answer is shown.
    is_slow: bool,
}

#[derive(Debug, Default)]
enum Answer {
    #[default]
    None,
    Empty,
    Holds(Volume),
}

impl fmt::Debug for SystemDrives {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut shown = formatter.debug_struct("SystemDrives");
        shown.field("known", &self.known).finish_non_exhaustive()
    }
}

impl SystemDrives {
    /// The drives with the letters `A` to `Z`. The id is the letter, so `C:\Users` is `/c/Users`.
    #[cfg(windows)]
    pub fn new() -> Result<Self, DomainError> {
        let id = |letter: char| RootId::parse(&letter.to_ascii_lowercase().to_string());
        let places = ('A'..='Z').map(|letter| {
            Ok(DrivePlace {
                id: id(letter)?,
                os_path: PathBuf::from(format!(r"{letter}:\")),
                label: format!("{letter}:"),
            })
        });
        let connected = move || {
            let letters = fdash_os::fs::drive_letters().into_iter();
            letters.filter_map(|letter| id(letter).ok()).collect()
        };
        let ask = |path: &Path| {
            let volume = fdash_os::fs::volume_at(path)?;
            Ok(volume.map(|volume| Volume {
                disk: volume.device,
                name: volume.name,
                writable: volume.writable,
                stores_links: volume.stores_links,
            }))
        };
        let places = places.collect::<Result<_, DomainError>>()?;
        Ok(Self::with(places, connected, ask))
    }

    /// Linux has one tree, with every disk in it.
    #[cfg(unix)]
    pub fn new() -> Result<Self, DomainError> {
        let id = RootId::parse("filesystem")?;
        let place = DrivePlace {
            id: id.clone(),
            os_path: PathBuf::from("/"),
            label: "File system".to_owned(),
        };
        let connected = move || vec![id.clone()];
        let ask = |_: &Path| Ok(Some(Volume::default()));
        Ok(Self::with(vec![place], connected, ask))
    }

    /// Drives that `connected` and `ask` tell about.
    pub fn with(
        places: Vec<DrivePlace>,
        connected: impl Fn() -> Vec<RootId> + Send + Sync + 'static,
        ask: impl Fn(&Path) -> io::Result<Option<Volume>> + Send + Sync + 'static,
    ) -> Self {
        Self {
            places,
            connected: Box::new(connected),
            ask: Arc::new(ask),
            known: Arc::default(),
        }
    }

    /// Asks a drive, unless it still owes an answer. Returns what to wait for.
    fn ask(&self, place: &DrivePlace) -> Option<JoinHandle<Result<(), DomainError>>> {
        let was_slow = {
            let mut known = lock(&self.known);
            let known = known.entry(place.id.clone()).or_default();
            if known.is_asked {
                return None;
            }
            known.is_asked = true;
            known.is_slow
        };
        let (ask, known) = (Arc::clone(&self.ask), Arc::clone(&self.known));
        let (id, path) = (place.id.clone(), place.os_path.clone());
        // Spawned: the thread goes on when nobody waits any more.
        let answered = tokio::spawn(run_blocking(move || {
            let answer = match ask(&path) {
                Ok(Some(volume)) => Answer::Holds(volume),
                Ok(None) => Answer::Empty,
                // It is there, but locked or not formatted: opening it says so.
                Err(_) => Answer::Holds(Volume::default()),
            };
            let mut known = lock(&known);
            let known = known.entry(id).or_default();
            known.answer = answer;
            known.is_asked = false;
            Ok(())
        }));
        (!was_slow).then_some(answered)
    }

    /// Asks these drives and waits for those that are not known to be late.
    async fn ask_all(&self, places: impl Iterator<Item = &DrivePlace>) {
        let answers: Vec<_> = places.filter_map(|place| self.ask(place)).collect();
        if timeout(ANSWER_LIMIT, join_all(answers)).await.is_err() {
            let mut known = lock(&self.known);
            let late = known.values_mut().filter(|known| known.is_asked);
            late.for_each(|known| known.is_slow = true);
        }
    }
}

#[async_trait]
impl Drives for SystemDrives {
    fn places(&self) -> Vec<DrivePlace> {
        self.places.clone()
    }

    async fn present(&self) -> Vec<Drive> {
        let connected = (self.connected)();
        // Another drive may come to the place of one that is gone.
        lock(&self.known).retain(|id, known| known.is_asked || connected.contains(id));
        let there = || {
            let places = self.places.iter();
            places.filter(|place| connected.contains(&place.id))
        };
        self.ask_all(there()).await;
        let known = lock(&self.known);
        let drives = there().filter_map(|place| {
            let volume = match known.get(&place.id).map(|known| &known.answer) {
                Some(Answer::Empty) => return None,
                Some(Answer::Holds(volume)) => volume.clone(),
                Some(Answer::None) | None => Volume::default(),
            };
            let id = place.id.clone();
            Some(Drive { id, volume })
        });
        drives.collect()
    }

    async fn disk(&self, os_path: &Path) -> Option<u64> {
        let mut places = self.places.iter();
        let place = places.find(|place| is_same_place(&place.os_path, os_path))?;
        self.ask_all(iter::once(place)).await;
        match &lock(&self.known).get(&place.id)?.answer {
            Answer::Holds(volume) => volume.disk,
            Answer::None | Answer::Empty => None,
        }
    }
}

/// Whether both paths are one, also when each writes the drive another way: `D:/`, `d:\`, `\\?\D:\`.
pub(super) fn is_same_place(one: &Path, other: &Path) -> bool {
    let whole_drive = |path: &Path| {
        let mut parts = path.components();
        let (Component::Prefix(drive), Some(Component::RootDir), None) =
            (parts.next()?, parts.next(), parts.next())
        else {
            return None;
        };
        match drive.kind() {
            Prefix::Disk(letter) | Prefix::VerbatimDisk(letter) => Some(letter),
            _ => None,
        }
    };
    let drive = whole_drive(one);
    one == other || drive.is_some() && drive == whole_drive(other)
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
