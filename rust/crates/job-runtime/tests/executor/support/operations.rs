//! No counterpart: short ways to write a plan.

use fdash_application::testing::test_path;
use fdash_domain::{EntryName, FileContent, Operation};

pub(crate) fn name(text: &str) -> EntryName {
    EntryName::parse(text).expect("a name")
}

pub(crate) fn copy(from: &str, to: &str) -> Operation {
    let (from, to) = (test_path(from), test_path(to));
    Operation::Copy { from, to }
}

pub(crate) fn mv(from: &str, to: &str) -> Operation {
    let (from, to) = (test_path(from), test_path(to));
    Operation::Move { from, to }
}

/// The two kinds of transfer, for tests that hold for both.
pub(crate) const TRANSFERS: [fn(&str, &str) -> Operation; 2] = [copy, mv];

pub(crate) fn rename(path: &str, new_name: &str) -> Operation {
    Operation::Rename {
        path: test_path(path),
        new_name: name(new_name),
    }
}

pub(crate) fn delete(path: &str) -> Operation {
    let path = test_path(path);
    Operation::Delete { path }
}

pub(crate) fn mkdir(path: &str) -> Operation {
    let path = test_path(path);
    Operation::Mkdir { path }
}

pub(crate) fn write(path: &str, content: &str) -> Operation {
    Operation::WriteFile {
        path: test_path(path),
        content: FileContent::new(content.as_bytes()),
    }
}
