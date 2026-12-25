//! How much memory the lists of entries may take.

use std::cell::Cell;
use std::rc::Rc;

use crate::error::FormatError;

/// Memory for the trees of all archives open at once, in bytes. A tree takes what it needs and gives it back when
/// it is dropped. Without it a small archive could end the plugin, and every other archive with it: 1,000 folders
/// need no more than 2,000 bytes of a name.
#[derive(Debug, Clone)]
pub struct Budget(Rc<Cell<usize>>);

impl Budget {
    pub fn new(bytes: usize) -> Self {
        Self(Rc::new(Cell::new(bytes)))
    }

    pub(crate) fn take(&self, bytes: usize) -> Result<(), FormatError> {
        let left = self.0.get().checked_sub(bytes).ok_or(FormatError::new(
            "The zip archive has too many entries, alone or together with the other open archives",
        ))?;
        self.0.set(left);
        Ok(())
    }

    pub(crate) fn give_back(&self, bytes: usize) {
        self.0.set(self.0.get().saturating_add(bytes));
    }
}
