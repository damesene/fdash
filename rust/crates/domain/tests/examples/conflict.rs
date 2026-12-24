//! Counterpart of `conflict.test.ts`. A number below 2, which `numberedName` refuses there, cannot be asked for.

use fdash_domain::{EntryName, numbered_names};

use crate::support::name;

#[test]
fn numbers_a_name_before_its_extension() {
    for (value, expected) in [
        ("report.pdf", ["report (2).pdf", "report (3).pdf"]),
        ("folder", ["folder (2)", "folder (3)"]),
        (".env", [".env (2)", ".env (3)"]),
        ("a.tar.gz", ["a.tar (2).gz", "a.tar (3).gz"]),
    ] {
        let numbered: Vec<_> = numbered_names(&name(value)).take(2).collect();
        assert_eq!(numbered, expected.map(name));
    }
}

#[test]
fn produces_names_that_are_valid_entry_names() {
    for numbered in numbered_names(&name("x.y")).take(10) {
        assert_eq!(EntryName::from_bytes(numbered.as_bytes()), Ok(numbered));
    }
}
