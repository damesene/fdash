//! Counterpart of `treeOf` in `packages/job-runtime/src/test-support/killed-plan.ts`.

use std::collections::BTreeMap;

use fdash_application::ports::{BlockingRoots, BlockingVfs, ListOptions, ReadOptions};
use fdash_application::testing::test_path;
use fdash_domain::{EntryKind, RootId, VfsPath};

/// Every item by path, with the content of files.
pub(crate) type Tree = BTreeMap<String, String>;

pub(crate) fn tree(items: &[(&str, &str)]) -> Tree {
    let text = |(path, item): &(&str, &str)| ((*path).to_owned(), (*item).to_owned());
    items.iter().map(text).collect()
}

/// Everything in the roots `media` and `backup`.
pub(crate) fn tree_of(roots: &dyn BlockingRoots) -> Tree {
    tree_in(roots, &["media", "backup"])
}

/// Everything in the roots `ids`.
pub(crate) fn tree_in(roots: &dyn BlockingRoots, ids: &[&str]) -> Tree {
    let mut tree = Tree::new();
    for id in ids {
        let vfs = roots.provider(&RootId::parse(id).unwrap()).unwrap();
        visit(&*vfs, vfs.root(), &mut tree);
    }
    tree
}

fn visit(vfs: &dyn BlockingVfs, folder: &VfsPath, tree: &mut Tree) {
    let listed = vfs.list(folder, &ListOptions::default()).unwrap();
    for entry in listed.entries {
        let item = match entry.kind {
            EntryKind::File => format!("file {}", text_of(vfs, &entry.path)),
            kind => kind.as_str().to_owned(),
        };
        tree.insert(entry.path.to_string(), item);
        if entry.kind == EntryKind::Directory {
            visit(vfs, &entry.path, tree);
        }
    }
}

fn text_of(vfs: &dyn BlockingVfs, path: &VfsPath) -> String {
    let mut data = vfs.read(path, ReadOptions::default()).unwrap().data;
    let mut bytes = Vec::new();
    let mut buffer = [0; 1024];
    loop {
        let length = data.read(&mut buffer).unwrap();
        if length == 0 {
            return String::from_utf8(bytes).unwrap();
        }
        bytes.extend_from_slice(buffer.get(..length).unwrap());
    }
}

/// The names in a folder, sorted.
pub(crate) fn names_in(roots: &dyn BlockingRoots, folder: &str) -> Vec<String> {
    let folder = test_path(folder);
    let vfs = roots.provider(folder.root_id()).unwrap();
    let entries = vfs.list(&folder, &ListOptions::default()).unwrap().entries;
    let mut names: Vec<_> = entries
        .iter()
        .map(|entry| entry.path.name().unwrap().to_string())
        .collect();
    names.sort();
    names
}
