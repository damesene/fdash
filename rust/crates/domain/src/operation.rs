//! The operations of a plan: every way in which a job changes files.

use std::borrow::Cow;
use std::slice::from_ref;

use fdash_json::Json;

use crate::entry_name::EntryName;
use crate::file_content::FileContent;
use crate::file_edit::FileEdit;
use crate::vfs_path::VfsPath;

/// One filesystem mutation. Operations are only ever executed by the core job runtime.
#[derive(Debug, Clone, PartialEq)]
pub enum Operation {
    Mkdir {
        path: VfsPath,
    },
    /// File or directory (recursive).
    Copy {
        from: VfsPath,
        to: VfsPath,
    },
    Move {
        from: VfsPath,
        to: VfsPath,
    },
    /// Rename inside the same directory.
    Rename {
        path: VfsPath,
        new_name: EntryName,
    },
    /// Recursive for directories, permanent in v1.
    Delete {
        path: VfsPath,
    },
    /// Small files only (limit from configuration, default 1 MiB), for example `.nfo` from plugins.
    WriteFile {
        path: VfsPath,
        content: FileContent,
    },
    /// A change of an existing file of any size (ADR-0049).
    EditFile(Box<FileEdit>),
    Plugin(PluginOperation),
}

/// Work done by plugin code inside the job worker (pack into an archive, unpack one). The plugin
/// reads only `inputs` (and items below them) and writes only `declared_outputs`: each output is
/// written through a stream the core gives it, into a partial file that the core renames atomically
/// at the end, so outputs get the same checks, conflict handling and cleanup as any other target
/// (brief 8.1, ADR-0003). An output may be a directory (unpacking): it is a write scope, the core
/// creates it when missing, and the plugin creates items below it, each through a core stream with
/// the plan's conflict policy. A root can be such a scope.
#[derive(Debug, Clone, PartialEq)]
pub struct PluginOperation {
    pub plugin_id: String,
    pub operation_id: String,
    pub input: Json,
    pub inputs: Vec<VfsPath>,
    pub declared_outputs: Vec<VfsPath>,
}

text_enum! {
    /// What an output is: a new file (an archive), or a folder to write into.
    OutputKind {
        File = "file",
        Directory = "directory",
    }
}

text_enum! {
    /// The kinds of [`Operation`].
    OperationType {
        Mkdir = "mkdir",
        Copy = "copy",
        Move = "move",
        Rename = "rename",
        Delete = "delete",
        WriteFile = "writeFile",
        EditFile = "editFile",
        Plugin = "pluginOperation",
    }
}

impl Operation {
    pub fn operation_type(&self) -> OperationType {
        match self {
            Self::Mkdir { .. } => OperationType::Mkdir,
            Self::Copy { .. } => OperationType::Copy,
            Self::Move { .. } => OperationType::Move,
            Self::Rename { .. } => OperationType::Rename,
            Self::Delete { .. } => OperationType::Delete,
            Self::WriteFile { .. } => OperationType::WriteFile,
            Self::EditFile(_) => OperationType::EditFile,
            Self::Plugin(_) => OperationType::Plugin,
        }
    }

    /// The paths the operation creates or replaces (empty for `Delete`).
    pub fn targets(&self) -> Cow<'_, [VfsPath]> {
        match self {
            Self::Mkdir { path } | Self::WriteFile { path, .. } => from_ref(path).into(),
            Self::EditFile(edit) => from_ref(&edit.path).into(),
            Self::Copy { to, .. } | Self::Move { to, .. } => from_ref(to).into(),
            Self::Rename { path, new_name } => {
                let target = path.parent().map(|parent| parent.child(new_name));
                target.into_iter().collect()
            }
            Self::Delete { .. } => Cow::default(),
            Self::Plugin(operation) => (&operation.declared_outputs).into(),
        }
    }

    /// Every path the operation modifies (removes, replaces or creates).
    pub fn writes(&self) -> Cow<'_, [VfsPath]> {
        match self {
            Self::Delete { path } => from_ref(path).into(),
            Self::Move { from, to } => vec![from.clone(), to.clone()].into(),
            Self::Rename { path, .. } => [from_ref(path), &self.targets()].concat().into(),
            _ => self.targets(),
        }
    }

    /// Every existing path the operation reads or acts upon.
    pub fn sources(&self) -> &[VfsPath] {
        match self {
            Self::Copy { from, .. } | Self::Move { from, .. } => from_ref(from),
            Self::Rename { path, .. } | Self::Delete { path } => from_ref(path),
            Self::Mkdir { .. } | Self::WriteFile { .. } => &[],
            Self::EditFile(edit) => edit.sources(),
            Self::Plugin(operation) => &operation.inputs,
        }
    }

    /// The paths that no longer exist after the operation.
    pub fn removes(&self) -> &[VfsPath] {
        if self.removes_source() {
            self.sources()
        } else {
            &[]
        }
    }

    /// Whether the operation removes its source when it is done (a later run finds the source gone).
    pub fn removes_source(&self) -> bool {
        matches!(
            self,
            Self::Move { .. } | Self::Rename { .. } | Self::Delete { .. }
        )
    }
}
