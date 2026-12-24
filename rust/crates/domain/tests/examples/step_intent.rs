//! Counterpart of `step-intent.test.ts`: the evidence that a step was done. Whether an item is the
//! recorded one or another with its number is in `tests/step_intent.rs`.

use fdash_domain::{Entry, EntryKind, FolderAtSource, ItemMark, StepIntent};

use crate::support::path;

/// Long after every item here was made.
const NOW: i64 = 1_700_000_000_000;

fn file() -> Entry {
    Entry {
        path: path("/media/a.txt"),
        kind: EntryKind::File,
        size: Some(5),
        mtime_ms: 100_000,
        mode: None,
        is_hidden: false,
        symlink: None,
        child_count: None,
        identity: Some("1:10".to_owned()),
        born: Some("7".to_owned()),
        born_uncertain: false,
    }
}

fn numbered(identity: &str, entry: Entry) -> Entry {
    Entry {
        identity: Some(identity.to_owned()),
        ..entry
    }
}

fn born(born: &str, entry: Entry) -> Entry {
    Entry {
        born: Some(born.to_owned()),
        ..entry
    }
}

fn sized(size: u64, entry: Entry) -> Entry {
    Entry {
        size: Some(size),
        ..entry
    }
}

fn changed_at(mtime_ms: i64, entry: Entry) -> Entry {
    Entry { mtime_ms, ..entry }
}

fn folder(entry: Entry) -> Entry {
    Entry {
        kind: EntryKind::Directory,
        ..entry
    }
}

/// The same item after more was written to it.
fn grown() -> Entry {
    sized(9, changed_at(900_000, file()))
}

fn intent(source: &Entry) -> StepIntent {
    StepIntent::new(source, None, NOW)
}

#[test]
fn finds_a_renamed_item_by_its_identity_also_when_its_content_changed_since() {
    let intent = intent(&file());
    assert!(intent.has_landed(Some(&grown()), None));
    // While the source exists, the same identity is another hard link, not a finished rename.
    assert!(!intent.has_landed(Some(&grown()), Some(&file())));
    // Another item took the source's name since.
    assert!(intent.has_landed(Some(&grown()), Some(&numbered("1:77", file()))));
}

#[test]
fn does_not_take_a_new_item_with_the_sources_old_number_for_the_source() {
    let intent = intent(&file());
    let other = born("8", grown());
    assert!(!intent.has_landed(Some(&other), None));
    assert!(!intent.was_renamed(&other, Some(&numbered("1:77", file()))));
    // Not even when it looks the same: the creation time says that it is another one.
    assert!(!intent.has_landed(Some(&born("8", file())), None));
}

#[test]
fn asks_for_the_same_size_and_time_where_a_creation_time_is_not_known() {
    let unknown = || Entry {
        born: None,
        ..file()
    };
    for (source, target) in [
        (unknown(), unknown()),
        (file(), unknown()),
        (unknown(), file()),
    ] {
        let intent = intent(&source);
        assert!(intent.was_renamed(&target, None));
        for changed in [
            sized(9, target.clone()),
            changed_at(900_000, target.clone()),
            folder(target.clone()),
        ] {
            assert!(!intent.was_renamed(&changed, None), "{changed:?}");
            assert!(!intent.has_landed(Some(&changed), None), "{changed:?}");
        }
    }
}

#[test]
fn finds_a_copy_by_kind_size_and_time_with_the_tolerance_file_systems_need() {
    let intent = intent(&file());
    let copy = || numbered("1:99", file());
    assert!(intent.has_landed(Some(&changed_at(98_500, copy())), Some(&file())));
    assert!(!intent.has_landed(Some(&changed_at(97_000, copy())), Some(&file())));
    assert!(!intent.has_landed(Some(&sized(6, copy())), None));
    assert!(!intent.has_landed(Some(&folder(copy())), None));
    assert!(!intent.has_landed(None, None));
}

#[test]
fn does_not_take_an_item_that_looked_the_same_before_the_step_as_proof() {
    let before = numbered("1:50", file());
    let intent = StepIntent::new(&file(), Some(&before), NOW);
    assert!(intent.lookalike);
    assert!(!intent.has_landed(Some(&before), None));
    assert!(intent.has_landed(Some(&file()), None));
    // Once the copy is recorded as made, it is the copy.
    let copied = StepIntent {
        copied: true,
        ..intent
    };
    assert!(copied.has_landed(Some(&numbered("1:51", file())), None));
    let different = sized(1, file());
    assert!(!StepIntent::new(&file(), Some(&different), NOW).lookalike);
}

#[test]
fn knows_a_folder_of_which_only_the_emptied_source_was_left_to_remove() {
    let source = folder(changed_at(1, file()));
    let intent = StepIntent {
        emptied: true,
        ..intent(&source)
    };
    let target = folder(changed_at(900_000, numbered("2:7", file())));
    assert!(intent.has_landed(Some(&target), None));
    assert!(!intent.has_landed(Some(&target), Some(&source)));
    assert!(!intent.has_landed(Some(&file()), None));
}

#[test]
fn notices_any_change_of_an_item() {
    let mark = ItemMark::of(&file());
    assert!(mark.is_unchanged(&file()));
    assert!(!mark.is_unchanged(&sized(6, file())));
    assert!(!mark.is_unchanged(&changed_at(100_001, file())));
    // Some network filesystems give an unchanged file a new number.
    assert!(mark.is_unchanged(&numbered("1:11", file())));
}

#[test]
fn says_that_a_number_and_a_creation_time_prove_nothing() {
    let at = |ms: i64| Some(format!("{ms}000001"));
    let text = |born: &str| Some(born.to_owned());
    for (made, born, is_weak) in [
        ("long before", at(NOW - 2_001), false),
        ("just before", at(NOW - 1_999), true),
        ("later, by a wrong clock", at(NOW + 60_000), true),
        (
            "at a whole 10 ms, as on FAT",
            text("1600000000010000000"),
            true,
        ),
        ("at a whole millisecond", text("1600000000011000000"), false),
        ("at an unknown time", None, false),
        ("at a time that is no number", text("x"), true),
    ] {
        let source = Entry { born, ..file() };
        assert_eq!(intent(&source).proof.is_weak(), is_weak, "made {made}");
    }
}

#[test]
fn knows_when_the_marked_item_may_have_gone_to_the_target_and_another_got_its_number_and_time() {
    let copied = |intent: &StepIntent| StepIntent {
        copied: true,
        ..intent.clone()
    };
    let whole_time = format!("{NOW}000000");
    let (strong, weak) = (intent(&file()), intent(&born(&whole_time, file())));
    let copy = || born("9", numbered("2:1", file()));
    assert!(!weak.may_have_gone(&copy()));
    assert!(copied(&weak).may_have_gone(&copy()));
    // A rename on FAT keeps the creation time and changes the number.
    assert!(weak.may_have_gone(&born(&whole_time, copy())));
    // Elsewhere two items made in one step of the clock have the same one.
    let exact_time = format!("{NOW}000001");
    let exact = intent(&born(&exact_time, file()));
    assert!(!exact.may_have_gone(&born(&exact_time, copy())));
    assert!(!copied(&strong).may_have_gone(&copy()));
    assert!(!strong.may_have_gone(&born("7", copy())));
}

/// Of the Rust core alone (ADR-0040, 22).
#[test]
fn tells_a_folder_from_the_renamed_one_by_the_creation_time_that_goes_along() {
    let recorded = folder(file());
    let intent = intent(&recorded);
    let unknown = |entry| Entry {
        born: None,
        ..entry
    };
    let at = |source: Entry, target: Entry| intent.folder_at_source(&source, &target);
    let renumbered = || numbered("1:77", recorded.clone());
    let new = || numbered("1:30", born("9", recorded.clone()));

    assert_eq!(at(new(), renumbered()), FolderAtSource::Other);
    // Also when the new one got the number of the renamed one.
    let reused = born("9", recorded.clone());
    assert_eq!(at(reused, renumbered()), FolderAtSource::Other);
    // The rename did not happen: a folder that was there or was made for the contents.
    assert_eq!(at(recorded.clone(), new()), FolderAtSource::Recorded);
    // The recorded creation time at both, at neither, or not known.
    assert_eq!(at(recorded.clone(), renumbered()), FolderAtSource::Unsure);
    let another = numbered("1:77", born("8", recorded.clone()));
    assert_eq!(at(new(), another), FolderAtSource::Unsure);
    let untold = at(unknown(new()), unknown(renumbered()));
    assert_eq!(untold, FolderAtSource::Unsure);
}
