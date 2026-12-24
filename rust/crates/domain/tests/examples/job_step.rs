//! Counterpart of `job-step.test.ts`.

use fdash_domain::{EntryName, StepRef};

use crate::support::{name, names};

#[test]
fn a_step_ref_is_well_formed_and_unambiguous_for_any_name() {
    let bytes = EntryName::from_bytes(b"a\xff").expect("a valid name");
    let step_ref = StepRef::new(0, &[bytes, name("b/c")]);
    assert_eq!(step_ref.as_str(), "0:a%FF/b%2Fc");
    assert_ne!(
        StepRef::new(0, &names(&["b", "c"])),
        StepRef::new(0, &names(&["b/c"]))
    );
}

/// Of the Rust core alone (ADR-0040, 22).
#[test]
fn a_step_ref_knows_the_items_below_a_folder() {
    let at = |index, relative: &[&str]| StepRef::new(index, &names(relative));
    assert!(at(1, &["d"]).is_below(&at(1, &[])));
    assert!(at(1, &["d", "a"]).is_below(&at(1, &["d"])));
    assert!(!at(1, &["d"]).is_below(&at(1, &["d"])));
    assert!(!at(1, &[]).is_below(&at(1, &[])));
    assert!(!at(1, &["d2"]).is_below(&at(1, &["d"])));
    assert!(!at(11, &["d"]).is_below(&at(1, &[])));
}
