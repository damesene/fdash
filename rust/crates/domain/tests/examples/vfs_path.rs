//! Counterpart of `vfs-path.test.ts`. That any path survives its text form is a property
//! (`tests/properties/paths.rs`).

use fdash_domain::{DomainErrorCode, VfsPath};

use crate::support::{code, media, name, names, path};

fn parse(text: &str) -> VfsPath {
    VfsPath::parse(media(), text).expect("a valid path")
}

#[test]
fn parses_the_root() {
    let root = parse("/");
    assert!(root.is_root());
    assert_eq!(root.to_string(), "/media");
}

#[test]
fn parses_nested_segments_keeping_spaces_and_parentheses() {
    let alien = parse("/Movies/Alien (1979)");
    assert_eq!(alien.segments(), names(&["Movies", "Alien (1979)"]));
    assert_eq!(alien.to_string(), "/media/Movies/Alien (1979)");
}

#[test]
fn rejects_what_is_no_path_below_a_root() {
    use DomainErrorCode::{InvalidName, ValidationError};
    for (text, expected) in [
        ("", ValidationError),
        ("a/b", ValidationError),
        ("//", InvalidName),
        ("/a//b", InvalidName),
        ("/a/", InvalidName),
        ("/.", InvalidName),
        ("/a/../b", InvalidName),
        ("/..", InvalidName),
        ("/a\0b", InvalidName),
    ] {
        let found = code(VfsPath::parse(media(), text));
        assert_eq!(found, Some(expected), "{text:?}");
    }
}

#[test]
fn does_not_normalise_unicode_nfc_and_nfd_forms_stay_different_paths() {
    assert_ne!(parse("/caf\u{e9}"), parse("/cafe\u{301}"));
}

#[test]
fn reads_the_unix_like_form_the_root_id_is_the_first_segment() {
    assert_eq!(path("/media"), VfsPath::root(media()));
    let deep = path("/media/Deep/level 1");
    assert_eq!(deep.root_id(), &media());
    assert_eq!(deep.segments(), names(&["Deep", "level 1"]));
    assert_eq!(deep.to_string(), "/media/Deep/level 1");
}

#[test]
fn rejects_what_is_no_text_of_a_path() {
    for text in [
        "",
        "/",
        "//",
        "media",
        "media:/a",
        "media:/",
        "/media/",
        "/media/a/",
        "/media//a",
        "/Media/a",
        "/me dia/a",
        "/me%64ia/a",
        "media/a",
        "/media/./a",
    ] {
        assert!(VfsPath::parse_text(text).is_err(), "{text:?}");
    }
}

#[test]
fn writes_a_colon_in_a_name_as_an_escape_and_refuses_a_raw_one() {
    let escaped = path("/media/a%3Ab");
    assert_eq!(escaped.root_id(), &media());
    assert_eq!(escaped.segments(), names(&["a:b"]));
    assert_eq!(escaped.to_string(), "/media/a%3Ab");
    assert!(VfsPath::parse_text("/media/a:b").is_err());
}

#[test]
fn the_root_has_no_parent_and_no_name() {
    let root = VfsPath::root(media());
    assert_eq!(root.parent(), None);
    assert_eq!(root.name(), None);
}

#[test]
fn contains_and_is_ancestor_of_respect_segment_boundaries() {
    let movies = path("/media/Movies");
    let alien = movies.child(&name("Alien"));
    assert!(movies.contains(&alien) && movies.is_ancestor_of(&alien));
    assert!(movies.contains(&movies) && !movies.is_ancestor_of(&movies));
    assert!(!movies.contains(&path("/media/MoviesExtra")));
}

#[test]
fn paths_in_different_roots_never_contain_each_other() {
    let (movies, other) = (path("/media/Movies"), path("/backup/Movies"));
    assert!(!movies.contains(&other));
    assert_ne!(movies, other);
}

#[test]
fn relative_segments_returns_the_remainder_or_nothing() {
    let (movies, alien) = (path("/media/Movies"), path("/media/Movies/Alien"));
    assert_eq!(
        movies.relative_segments(&alien),
        Some(&names(&["Alien"])[..])
    );
    assert_eq!(alien.relative_segments(&movies), None);
}
