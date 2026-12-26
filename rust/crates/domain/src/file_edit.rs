//! A change of an existing file, told as what the whole file is afterwards (ADR-0049).

use crate::file_content::FileContent;
use crate::vfs_path::VfsPath;

/// SHA-256 of some bytes.
pub type Sha256Sum = [u8; 32];

/// The new content of an existing file. It is no list of writes: the pieces are the whole file in
/// order, and the core finds out how to make it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileEdit {
    pub path: VfsPath,
    /// What the plugin saw. A file that is something else by now is left alone.
    pub expected: ExpectedFile,
    /// The new file from its first byte to its last.
    pub pieces: Vec<EditPiece>,
    /// The bytes that come with the plan: those of every [`EditPiece::New`], one after the other.
    pub content: FileContent,
    /// What the edit means, for people. The word of the plugin; nothing checks it.
    pub changes: Vec<EditChange>,
    /// Keep the modification time, which hides the edit from a backup that compares size and time.
    pub keep_time: bool,
    /// The names (hard links) the file had when the plan was checked, where that is known.
    pub links: Option<u64>,
    /// The user agreed that a file with several names is separated from the others.
    pub may_separate_links: bool,
    /// The file, then those that pieces come from.
    sources: Vec<VfsPath>,
}

/// The file an edit was made for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpectedFile {
    pub size: u64,
    pub mtime_ms: i64,
    /// Parts the plugin has read. Every byte that the edit drops lies in one of them.
    pub parts: Vec<FilePart>,
}

/// Some bytes of a file, by their checksum.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FilePart {
    pub offset: u64,
    pub length: u64,
    pub sha256: Sha256Sum,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EditPiece {
    /// Bytes of the file as it is.
    Old {
        offset: u64,
        length: u64,
    },
    /// The next bytes of [`FileEdit::content`].
    New {
        length: u64,
    },
    Zeros {
        length: u64,
    },
    /// Bytes of another file, such as a picture.
    File {
        path: VfsPath,
        part: FilePart,
    },
}

/// One change in words: "Title", the old one, the new one.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EditChange {
    pub label: String,
    /// `None`: there was nothing.
    pub before: Option<String>,
    /// `None`: it is removed.
    pub after: Option<String>,
}

impl EditPiece {
    pub fn length(&self) -> u64 {
        match self {
            Self::Old { length, .. } | Self::New { length } | Self::Zeros { length } => *length,
            Self::File { part, .. } => part.length,
        }
    }
}

impl FileEdit {
    pub fn new(
        path: VfsPath,
        expected: ExpectedFile,
        pieces: Vec<EditPiece>,
        content: FileContent,
        changes: Vec<EditChange>,
        keep_time: bool,
    ) -> Self {
        let other_files = pieces.iter().filter_map(|piece| match piece {
            EditPiece::File { path, .. } => Some(path.clone()),
            _ => None,
        });
        Self {
            sources: std::iter::once(path.clone()).chain(other_files).collect(),
            path,
            expected,
            pieces,
            content,
            changes,
            keep_time,
            links: None,
            may_separate_links: false,
        }
    }

    /// Every file the edit reads, the edited one first.
    pub fn sources(&self) -> &[VfsPath] {
        &self.sources
    }

    /// The size of the new file. Lengths that no file can have together count as the largest one, which
    /// the checks of a plan refuse.
    pub fn new_size(&self) -> u64 {
        let lengths = self.pieces.iter().map(EditPiece::length);
        lengths.fold(0, u64::saturating_add)
    }

    /// How many bytes the pieces take from [`Self::content`].
    pub fn new_bytes(&self) -> u64 {
        let new = self.pieces.iter().filter_map(|piece| match piece {
            EditPiece::New { length } => Some(*length),
            _ => None,
        });
        new.fold(0, u64::saturating_add)
    }

    /// The length of all texts for people, in bytes.
    pub fn text_bytes(&self) -> usize {
        let length = |text: &Option<String>| text.as_ref().map_or(0, String::len);
        let changes = self.changes.iter();
        changes
            .map(|change| change.label.len() + length(&change.before) + length(&change.after))
            .sum()
    }

    /// Whether the file has more names than this one, and nobody agreed to separate them.
    pub fn is_left_out(&self, links: Option<u64>) -> bool {
        !self.may_separate_links && links.is_some_and(|links| links > 1)
    }
}
