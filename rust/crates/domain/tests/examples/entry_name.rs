//! Which names are accepted, how they are split and how bytes that are no UTF-8 are written.

use fdash_domain::{DomainErrorCode, EntryName, decode_segment};
use fdash_json::WireText;

use crate::support::{code, name};

#[test]
fn accepts_any_name_because_platform_rules_belong_to_adapters() {
    let long = "x".repeat(300);
    for value in [
        "a",
        "Alien (1979).mkv",
        ".hidden",
        "with\\backslash",
        "trailing.",
        "CON",
        &long,
    ] {
        assert!(EntryName::parse(value).is_ok(), "{value}");
    }
}

#[test]
fn rejects_what_is_no_name_as_invalid_name() {
    let invalid = Some(DomainErrorCode::InvalidName);
    for value in ["", ".", "..", "nul\0"] {
        assert_eq!(code(EntryName::parse(value)), invalid, "{value:?}");
    }
    // Half of a surrogate pair, and escaped bytes that are valid UTF-8 together.
    let (low, high) = ([0xdc00, 0x6c], [0xd800, 0x78]);
    for units in [low, high, [0xdcc3, 0xdca9]] {
        let text = WireText::from_utf16(&units);
        assert_eq!(code(EntryName::from_text(&text)), invalid, "{text:?}");
    }
}

#[test]
fn treats_names_starting_with_a_dot_as_hidden() {
    assert!(name(".git").is_hidden());
    assert!(!name("git").is_hidden());
}

#[test]
fn splits_a_name_into_its_stem_and_its_extension() {
    for (value, stem, extension) in [
        ("movie.final.mkv", "movie.final", ".mkv"),
        ("README", "README", ""),
        (".bashrc", ".bashrc", ""),
        ("archive.", "archive", "."),
    ] {
        let expected = (stem.as_bytes(), extension.as_bytes());
        assert_eq!(name(value).split_extension(), expected, "{value}");
    }
}

#[test]
fn accepts_colons_slashes_and_backslashes_the_provider_decides_what_its_platform_can_store() {
    for value in ["a:b", "a/b", "a\\b", "C:"] {
        assert!(EntryName::parse(value).is_ok(), "{value}");
    }
}

#[test]
fn keeps_nfc_and_nfd_forms_distinct() {
    let (nfc, nfd) = (name("\u{e9}"), name("e\u{301}"));
    assert_ne!(nfc, nfd);
    assert_ne!(nfc.as_bytes(), nfd.as_bytes());
}

#[test]
fn escapes_invalid_utf8_bytes_reversibly_and_shows_them_readably() {
    let bytes = b"a\xffb\xc3";
    let escaped = EntryName::from_bytes(bytes).expect("a valid name");
    assert!(escaped.has_escaped_bytes());
    assert_eq!(escaped.to_string(), "a\\xFFb\\xC3");
    let text = WireText::from_utf16(&[0x61, 0xdcff, 0x62, 0xdcc3]);
    assert_eq!(escaped.to_text(), text);
    let read = EntryName::from_text(&text).expect("a valid name");
    assert_eq!(read.as_bytes(), bytes);
    assert!(!name("\u{1f600}").has_escaped_bytes());
}

#[test]
fn accepts_only_the_canonical_spelling_of_a_name() {
    assert_eq!(decode_segment("caf\u{e9}"), Ok(name("caf\u{e9}")));
    assert_eq!(decode_segment("a%3Ab%25%2F"), Ok(name("a:b%/")));
    for spelling in ["caf%C3%A9", "a:b", "a%3ab", "%41", "a/b", "%7F%"] {
        assert!(decode_segment(spelling).is_err(), "{spelling}");
    }
}
