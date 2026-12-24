//! No counterpart: the use case bodies that are still to be ported, by package (rust-plan.md, section
//! 9). Who ports one removes its line. With the last one this test and `not_ported.rs` go away.

#![expect(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "reads the sources; a test ends where its setup is wrong"
)]

mod not_ported_lists;

use std::fs;
use std::path::Path;

use not_ported_lists::{jobs, storage};

#[test]
fn the_lists_name_every_body_that_is_not_ported() {
    let mut found = Vec::new();
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    collect(&source, &mut found);
    let mut listed = [storage::NOT_PORTED, jobs::NOT_PORTED].concat();
    found.sort_unstable();
    listed.sort_unstable();
    assert_eq!(found, listed);
}

/// Names given to `not_ported("...")` in the files below `folder`.
fn collect(folder: &Path, found: &mut Vec<String>) {
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            collect(&path, found);
            continue;
        }
        let text = fs::read_to_string(&path).unwrap();
        let calls = text.split("not_ported(\"").skip(1);
        found.extend(calls.map(|call| call.split('"').next().unwrap().to_owned()));
    }
}
