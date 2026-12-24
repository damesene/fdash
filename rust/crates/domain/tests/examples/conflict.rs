//! Counterpart of `conflict.test.ts`.

use fdash_domain::{EntryName, numbered_name};

use crate::support::name;

#[test]
fn numbers_a_name_before_its_extension() {
    for (value, number, expected) in [
        ("report.pdf", 2, "report (2).pdf"),
        ("report.pdf", 3, "report (3).pdf"),
        ("folder", 2, "folder (2)"),
        (".env", 2, ".env (2)"),
        ("a.tar.gz", 2, "a.tar (2).gz"),
    ] {
        assert_eq!(numbered_name(&name(value), number), name(expected));
    }
}

#[test]
fn produces_names_that_are_valid_entry_names() {
    let numbered = numbered_name(&name("x.y"), 10);
    assert_eq!(
        EntryName::from_bytes(numbered.as_bytes()),
        Ok(name("x (10).y"))
    );
}
