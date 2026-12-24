//! No counterpart: the items of one folder, looked up one after another.

use std::ffi::OsStr;
use std::io;
#[cfg(windows)]
use std::sync::atomic::{AtomicBool, Ordering};

use super::{Folder, ItemLook};

/// Looks up many items of a folder, in the quickest way that is still exact.
#[derive(Debug)]
pub struct ItemLooks<'a> {
    folder: &'a Folder,
    /// The filesystem answers no questions by name (a network share). Asking costs a round trip there,
    /// so it is asked once.
    #[cfg(windows)]
    only_opens: AtomicBool,
}

impl<'a> ItemLooks<'a> {
    pub fn new(folder: &'a Folder) -> Self {
        Self {
            folder,
            #[cfg(windows)]
            only_opens: AtomicBool::new(false),
        }
    }

    /// About the item `name`, also when it is a link.
    pub fn look(&self, name: &OsStr) -> io::Result<ItemLook> {
        #[cfg(windows)]
        if !self.only_opens.load(Ordering::Relaxed) {
            match self.folder.look_by_name(name) {
                Ok(Some(look)) => return Ok(look),
                Ok(None) => {}
                Err(_) => self.only_opens.store(true, Ordering::Relaxed),
            }
        }
        self.folder.stats_of(name).map(|stats| stats.look())
    }
}
