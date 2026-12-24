//! Counterpart of `name-rules.test.ts`. That a suggested name can always be stored is a property
//! (`tests/properties/names.rs`).

use fdash_domain::{
    EntryName, NameCharset, NameProblem, NameRules, is_windows_device_name, name_problem, safe_name,
};

use crate::support::name;

const LINUX: NameRules = NameRules {
    charset: NameCharset::Posix,
    requires_utf8: false,
    max_length: 255,
};
const SMB: NameRules = NameRules {
    charset: NameCharset::Windows,
    requires_utf8: true,
    max_length: 255,
};

fn not_utf8() -> EntryName {
    EntryName::from_bytes(b"a\xffb").expect("a valid name")
}

fn at_most(max_length: usize, rules: NameRules) -> NameRules {
    NameRules {
        max_length,
        ..rules
    }
}

#[test]
fn accepts_ordinary_names_on_every_root() {
    for value in [
        "a.txt",
        "Résumé.pdf",
        "photo (2).jpg",
        "\u{1f600}",
        "e\u{301}",
    ] {
        assert_eq!(name_problem(&name(value), &LINUX), None, "{value}");
        assert_eq!(name_problem(&name(value), &SMB), None, "{value}");
    }
}

#[test]
fn finds_what_a_windows_or_smb_root_cannot_store() {
    for (value, problem) in [
        ("a:b", Some(NameProblem::ReservedCharacter)),
        ("what?", Some(NameProblem::ReservedCharacter)),
        ("tab\tname", Some(NameProblem::ReservedCharacter)),
        ("CON", Some(NameProblem::ReservedName)),
        ("lpt1.txt", Some(NameProblem::ReservedName)),
        ("console", None),
        ("end.", Some(NameProblem::TrailingDotOrSpace)),
        ("end ", Some(NameProblem::TrailingDotOrSpace)),
    ] {
        assert_eq!(name_problem(&name(value), &SMB), problem, "{value:?}");
    }
    assert_eq!(name_problem(&not_utf8(), &SMB), Some(NameProblem::NotUtf8));
}

#[test]
fn refuses_only_a_slash_and_too_long_names_on_a_posix_root_escaped_bytes_included() {
    assert_eq!(name_problem(&name("a:b?"), &LINUX), None);
    assert_eq!(name_problem(&name("CON"), &LINUX), None);
    assert_eq!(name_problem(&not_utf8(), &LINUX), None);
    let slash = name_problem(&name("x/y"), &LINUX);
    assert_eq!(slash, Some(NameProblem::ReservedCharacter));
    let only_utf8 = NameRules {
        requires_utf8: true,
        ..LINUX
    };
    let escaped = name_problem(&not_utf8(), &only_utf8);
    assert_eq!(escaped, Some(NameProblem::NotUtf8));
}

#[test]
fn measures_length_in_utf8_bytes_on_posix_and_utf16_units_on_windows() {
    // 256 UTF-8 bytes, 128 UTF-16 units.
    let umlauts = name(&"\u{e4}".repeat(128));
    let too_long = Some(NameProblem::TooLong);
    assert_eq!(name_problem(&umlauts, &LINUX), too_long);
    assert_eq!(name_problem(&umlauts, &SMB), None);
    assert_eq!(name_problem(&name(&"a".repeat(255)), &LINUX), None);
    assert_eq!(name_problem(&name(&"a".repeat(256)), &SMB), too_long);
}

#[test]
fn covers_every_device_name_windows_reserves_com0_lpt0_and_the_superscript_forms_included() {
    for value in [
        "COM0",
        "lpt0",
        "COM\u{b9}",
        "lpt\u{b3}.txt",
        "com9.tar.gz",
        "AUX",
        "nul.",
    ] {
        assert!(is_windows_device_name(value.as_bytes()), "{value}");
        let problem = name_problem(&name(value), &SMB);
        assert_eq!(problem, Some(NameProblem::ReservedName), "{value}");
    }
    for value in [
        "COM10",
        "lpt",
        "com\u{2074}",
        "console",
        "auxiliary.txt",
        "x.nul",
    ] {
        assert!(!is_windows_device_name(value.as_bytes()), "{value}");
    }
}

#[test]
fn keeps_a_name_the_root_can_store_as_it_is() {
    // Never normalised.
    let decomposed = name("e\u{301}.txt");
    assert_eq!(safe_name(&decomposed, &SMB), decomposed);
    assert_eq!(safe_name(&not_utf8(), &LINUX), not_utf8());
}

#[test]
fn suggests_a_close_name_for_each_problem() {
    for (value, rules, suggested) in [
        ("a<b>:\"c\"|d?*", SMB, "a_b___c__d__"),
        ("CON", SMB, "_CON"),
        ("nul.tar.gz", SMB, "_nul.tar.gz"),
        ("draft. ", SMB, "draft__"),
        ("x/y", LINUX, "x_y"),
    ] {
        assert_eq!(safe_name(&name(value), &rules), name(suggested));
    }
    assert_eq!(safe_name(&not_utf8(), &SMB), name("a_b"));
}

#[test]
fn shortens_a_long_name_before_its_extension_never_inside_a_character() {
    let umlauts = |count| name(&format!("{}.mkv", "\u{e4}".repeat(count)));
    let short = safe_name(&umlauts(200), &LINUX);
    assert_eq!(short, umlauts(125));
    assert!(short.as_bytes().len() <= 255);
    let smileys = |count| name(&"\u{1f600}".repeat(count));
    assert_eq!(safe_name(&smileys(70), &LINUX), smileys(63));
}

#[test]
fn drops_an_extension_that_leaves_no_room_for_a_character_before_it() {
    let rules = at_most(13, LINUX);
    let long = name("\u{1f300}.a\u{d7b0}0a \u{11800}");
    assert_eq!(safe_name(&long, &rules), name("\u{1f300}.a\u{d7b0}0a "));
    // Exactly enough room for one.
    let exact = name("\u{1f300}\u{1f300}.abcdefgh");
    assert_eq!(safe_name(&exact, &rules), name("\u{1f300}.abcdefgh"));
}

#[test]
fn still_gives_a_name_where_not_even_the_first_character_fits() {
    let cyclone = name("\u{1f300}.txt");
    assert_eq!(safe_name(&cyclone, &at_most(3, LINUX)), name("_"));
    let cyclones = name("\u{1f300}\u{1f300}");
    assert_eq!(safe_name(&cyclones, &at_most(1, SMB)), name("_"));
}

#[test]
fn does_not_shorten_a_name_to_one_no_root_can_store() {
    let console = safe_name(&name("CONSOLE.txt"), &at_most(7, SMB));
    assert_eq!(console, name("_CO.txt"));
    let dots = safe_name(&name("..abc"), &at_most(2, LINUX));
    assert_eq!(dots, name("__"));
}
