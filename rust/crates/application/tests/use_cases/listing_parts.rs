//! Listing a folder in parts.

use std::collections::BTreeSet;
use std::sync::Arc;

use fdash_application::ports::EntryParts;
use fdash_application::testing::{InMemoryVfs, test_path};
use fdash_application::use_cases::ListDirectoryOptions;
use fdash_domain::{DomainError, DomainErrorCode, Entry};
use futures_util::{StreamExt as _, TryStreamExt as _};
use proptest::prelude::*;

use super::support::{Setup, code, root};

/// A root whose folder `many` has these files, listed in pages of so many.
fn many(names: &BTreeSet<String>, page_size: Option<usize>) -> (Setup, Arc<InMemoryVfs>) {
    let mut media = None;
    let test = Setup::new(|core| {
        let mut root = root(core, "/media");
        if let Some(size) = page_size {
            root = root.with_page_size(size);
        }
        root.seed_dir("/many");
        for name in names {
            root.seed_file(&format!("/many/{name}"), name.clone());
        }
        let root = Arc::new(root);
        media = Some(Arc::clone(&root));
        vec![root]
    });
    (test, media.unwrap())
}

fn names(names: &[&str]) -> BTreeSet<String> {
    names.iter().map(|name| (*name).to_owned()).collect()
}

fn parts(test: &Setup, show_hidden: bool) -> EntryParts {
    let dir = test_path("/media/many");
    let listings = &test.use_cases.list_directory_parts;
    let parts = listings.execute(&test.owner, &dir, show_hidden);
    test.run(parts).unwrap()
}

/// All pages of the listing that is one JSON text.
fn whole(test: &Setup, show_hidden: bool) -> Result<Vec<Entry>, DomainError> {
    let dir = test_path("/media/many");
    let mut entries = Vec::new();
    let mut options = ListDirectoryOptions {
        show_hidden,
        ..ListDirectoryOptions::default()
    };
    loop {
        let listings = &test.use_cases.list_directory;
        let page = test.run(listings.execute(&test.owner, &dir, options.clone()))?;
        entries.extend(page.entries);
        options.cursor = page.cursor;
        if options.cursor.is_none() {
            return Ok(entries);
        }
    }
}

proptest! {
    #[test]
    fn the_parts_together_are_the_whole_listing(
        names in prop::collection::btree_set("[.]?[a-zA-Z\u{e0}-\u{ff} ]{1,4}[a-z]", 0..40),
        page_size in prop::option::of(1..50_usize),
        show_hidden: bool,
    ) {
        let (test, _) = many(&names, page_size);
        let parts: Vec<_> = test.run(parts(&test, show_hidden).try_collect()).unwrap();
        let shown = names.iter().filter(|name| show_hidden || !name.starts_with('.')).count();
        prop_assert_eq!(parts.concat().len(), shown);
        prop_assert_eq!(parts.concat(), whole(&test, show_hidden).unwrap());
    }
}

#[test]
fn a_mount_whose_cursor_repeats_fails_instead_of_going_on_forever() {
    let (test, media) = many(&names(&["a", "b"]), Some(0));
    let mut parts = parts(&test, false);
    let failed = test.run(async {
        while parts.try_next().await?.is_some() {
            assert!(media.listing_signals.len() < 10, "goes on");
        }
        Ok(())
    });
    assert_eq!(code(failed), DomainErrorCode::PluginError);
    assert!(test.run(parts.next()).is_none());
}

#[test]
fn giving_up_cancels_the_look_ups_and_reads_no_further_page() {
    let (test, media) = many(&names(&["a", "b", "c"]), Some(1));
    let mut parts = parts(&test, false);
    test.run(parts.next()).unwrap().unwrap();
    let signals = media.listing_signals.all();
    let [Some(signal)] = signals.as_slice() else {
        panic!("{} listings", signals.len());
    };
    assert!(!signal.is_cancelled());
    drop(parts);
    assert!(signal.is_cancelled());
    assert_eq!(media.listing_signals.len(), 1);
}
