//! How the recorded item is told from another one with its file number, mostly by creation times; the other
//! evidence of a step is in `tests/examples/step_intent.rs`.

#![expect(clippy::expect_used, reason = "a test fails with a panic")]

use fdash_domain::{
    Entry, EntryKind, ItemMark, StepIntent, Symlink, VfsPath, is_same_item, looks_copied,
};

fn path(text: &str) -> VfsPath {
    VfsPath::parse_text(text).expect("a path")
}

fn file(born: Option<&str>, born_uncertain: bool) -> Entry {
    Entry {
        path: path("/media/a.txt"),
        kind: EntryKind::File,
        size: Some(5),
        mtime_ms: 10_000,
        mode: None,
        is_hidden: false,
        symlink: None,
        child_count: None,
        identity: Some("1:10".to_owned()),
        born: born.map(str::to_owned),
        born_uncertain,
        links: None,
    }
}

fn link(target: Option<&str>) -> Entry {
    let target = target.map(path);
    Entry {
        kind: EntryKind::Symlink,
        symlink: Some(Symlink { target }),
        ..file(None, false)
    }
}

#[test]
fn tells_the_recorded_item_from_another_with_its_number() {
    let sure = file(Some("7"), false);
    let unsure = file(Some("7"), true);
    let later_sure = file(Some("8"), false);
    let later_unsure = file(Some("8"), true);
    let none = file(None, false);
    let renumbered = Entry {
        identity: Some("1:11".to_owned()),
        ..sure.clone()
    };
    let cases = [
        ("both certain, equal", &sure, &sure, true, false),
        ("written at once, untouched", &unsure, &unsure, true, false),
        (
            "written at once, changed since",
            &unsure,
            &sure,
            true,
            false,
        ),
        ("both certain, different", &sure, &later_sure, false, true),
        (
            "the new one written at once",
            &sure,
            &later_unsure,
            false,
            true,
        ),
        (
            "the recorded one written at once",
            &unsure,
            &later_sure,
            false,
            true,
        ),
        ("both written at once", &unsure, &later_unsure, false, true),
        ("no creation time now", &sure, &none, false, false),
        ("no creation time recorded", &none, &sure, false, false),
        ("another number", &sure, &renumbered, false, true),
    ];
    for (name, recorded, now, marked, other) in cases {
        let mark = ItemMark::of(recorded);
        assert_eq!(mark.is_marked_item(now), marked, "{name}");
        assert_eq!(mark.may_be_other_item(now), other, "{name}");
    }
}

#[test]
fn finds_a_rename_whose_change_time_stands_for_the_creation_time_by_size_and_time() {
    let intent = StepIntent::new(&file(Some("7"), true), None, 1_700_000_000_000);
    let later = file(Some("8"), true);
    assert!(intent.was_renamed(&later, None));
    let grown = Entry {
        size: Some(9),
        ..later
    };
    assert!(!intent.was_renamed(&grown, None));
    assert!(!intent.was_renamed(&file(Some("8"), false), None));
}

#[test]
fn a_copied_link_is_told_by_its_target() {
    let source = link(Some("/media/b"));
    assert!(looks_copied(&source, &source));
    assert!(!looks_copied(&source, &link(Some("/media/c"))));
    assert!(!looks_copied(&source, &link(None)));
    // A target outside every root is not known.
    assert!(looks_copied(&link(None), &source));
}

#[test]
fn a_new_item_with_everything_of_the_old_one_but_its_creation_time_is_another() {
    let before = file(Some("7"), false);
    assert!(is_same_item(&before, &before));
    assert!(!is_same_item(&before, &file(Some("8"), false)));
}
