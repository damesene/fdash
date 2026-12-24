//! Counterpart of `packages/adapters-node/src/plugins/package/zip-extract.test.ts`.

use fdash_adapters::plugins::package::{PackageError, ZipLimits, extract_zip};
use fdash_domain::DomainErrorCode;

use crate::folder::Folder;
use crate::zip_writer::{Entry, entry, zip};

const LIMITS: ZipLimits = ZipLimits {
    max_entries: 10,
    max_total_bytes: 1024,
};

fn extract(entries: &[Entry], limits: ZipLimits) -> (Folder, Result<(), PackageError>) {
    let folder = Folder::new();
    let archive = folder.file("package.zip");
    std::fs::write(&archive, zip(entries)).unwrap();
    let extracted = extract_zip(&archive, &folder.file("out"), limits);
    (folder, extracted)
}

/// The message of the refusal; nothing else may have failed.
fn refusal(result: Result<(), PackageError>) -> String {
    let Err(PackageError::Refused(error)) = result else {
        panic!("not refused: {result:?}");
    };
    assert_eq!(error.code, DomainErrorCode::ValidationError);
    error.message
}

fn refused(entries: &[Entry]) -> String {
    refusal(extract(entries, LIMITS).1)
}

#[test]
fn unpacks_stored_and_deflated_files_and_folders() {
    let page = "<p>hello</p>".repeat(20);
    let (folder, extracted) = extract(
        &[
            entry("demo/", ""),
            entry("demo/manifest.json", r#"{"id":"demo"}"#),
            entry("demo/ui/index.html", &page).deflated(),
        ],
        LIMITS,
    );
    extracted.unwrap();
    assert_eq!(folder.read("out/demo/manifest.json"), r#"{"id":"demo"}"#);
    assert_eq!(folder.read("out/demo/ui/index.html"), page);
}

#[test]
fn refuses_unsafe_paths_before_writing_anything() {
    for name in [
        "/etc/passwd",
        "demo/../../escape.txt",
        "demo\\escape.txt",
        "C:/escape.txt",
    ] {
        let (folder, extracted) = extract(&[entry("first.txt", "a"), entry(name, "x")], LIMITS);
        let message = refusal(extracted);
        assert!(
            message.contains("not a safe relative path"),
            "{name}: {message}"
        );
        assert!(!folder.file("out").exists(), "{name}");
    }
}

/// On every system: a plugin must be portable.
#[test]
fn refuses_names_windows_cannot_store() {
    let long = "x".repeat(256);
    for name in [
        "demo/a.",
        "demo/a ",
        "demo./a",
        "NUL",
        "demo/nul.txt",
        "demo/Com1/",
        "demo/a?.js",
        &long,
    ] {
        let (folder, extracted) = extract(&[entry("first.txt", "a"), entry(name, "x")], LIMITS);
        let message = refusal(extracted);
        assert!(
            message.contains("cannot be stored on Windows"),
            "{name}: {message}"
        );
        assert!(!folder.file("out").exists(), "{name}");
    }
    let (_, extracted) = extract(&[entry(".a/null.txt", ""), entry("console", "")], LIMITS);
    extracted.unwrap();
}

#[test]
fn refuses_links_duplicate_names_and_archives_over_the_limits() {
    let message = refused(&[entry("link", "/etc").mode(0o120_777)]);
    assert!(message.contains("links are not allowed"), "{message}");
    let message = refused(&[entry("a.txt", "1"), entry("a.txt", "2")]);
    assert!(message.contains("appears twice"), "{message}");
    let limits = |max_entries| ZipLimits {
        max_entries,
        max_total_bytes: 10,
    };
    let many = extract(&[entry("a.txt", ""), entry("b.txt", "")], limits(1));
    assert!(refusal(many.1).contains("more than 1 entries"));
    let big = extract(&[entry("a.txt", &"x".repeat(20))], limits(5));
    assert!(refusal(big.1).contains("more than 10 bytes"));
}

/// These failed on the disk instead of as an invalid package (M5-24).
#[test]
fn refuses_names_that_cannot_all_be_files() {
    let clashes: [[&str; 2]; 4] = [
        ["a", "a/b"],
        ["a/b", "a"],
        ["Read.me", "read.ME"],
        ["A", "a/b"],
    ];
    for names in clashes {
        refused(&names.map(|name| entry(name, "x")));
    }
}

#[test]
fn refuses_an_entry_that_unpacks_to_more_than_it_declares() {
    let bomb = entry("bomb.txt", &"0".repeat(100_000)).deflated();
    let message = refused(&[bomb.declared_size(100)]);
    assert!(message.contains("size or checksum"), "{message}");
}

#[test]
fn refuses_a_file_that_is_no_zip_or_a_damaged_one() {
    let folder = Folder::new();
    let archive = folder.file("plain.zip");
    let target = folder.file("out");
    folder.write(
        "plain.zip",
        "not a zip at all, just text that is long enough",
    );
    refusal(extract_zip(&archive, &target, LIMITS));

    // Cut anywhere, or with any byte turned round, it is refused or read, but never a panic.
    let whole = zip(&[
        entry("a.txt", "content"),
        entry("b/c.txt", "more").deflated(),
    ]);
    for at in 0..whole.len() {
        std::fs::write(&archive, &whole[..at]).unwrap();
        refusal(extract_zip(&archive, &target, LIMITS));
        let mut damaged = whole.clone();
        damaged[at] ^= 0xff;
        std::fs::write(&archive, damaged).unwrap();
        let place = folder.file(&format!("damaged-{at}"));
        assert!(
            !matches!(
                extract_zip(&archive, &place, LIMITS),
                Err(PackageError::Io(_))
            ),
            "byte {at}"
        );
    }
}
