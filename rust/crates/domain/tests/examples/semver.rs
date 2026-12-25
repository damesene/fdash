//! Versions, their order and the ranges that hold them.

use fdash_domain::{SemanticVersion, VersionRange, satisfies_range};

fn version(text: &str) -> SemanticVersion {
    SemanticVersion::parse(text).expect("a valid version")
}

#[test]
fn parses_releases_pre_releases_and_build_metadata_and_refuses_anything_else() {
    let release = SemanticVersion {
        major: 1,
        minor: 2,
        patch: 3,
        prerelease: Vec::new(),
    };
    assert_eq!(version("1.2.3"), release);
    let beta = SemanticVersion {
        major: 0,
        minor: 1,
        patch: 0,
        prerelease: vec!["beta".to_owned(), "2".to_owned()],
    };
    assert_eq!(version("0.1.0-beta.2+build.5"), beta);
    for bad in ["1.2", "01.2.3", "v1.2.3", "1.2.3.4", "", "1.2.x"] {
        assert_eq!(SemanticVersion::parse(bad), None, "{bad}");
    }
}

#[test]
fn orders_versions_as_semver_does() {
    let sorted = [
        "0.9.9",
        "1.0.0-alpha",
        "1.0.0-alpha.1",
        "1.0.0-beta",
        "1.0.0-beta.2",
        "1.0.0-beta.11",
        "1.0.0",
        "1.0.1",
        "1.10.0",
        "2.0.0",
    ];
    for (older, newer) in sorted.iter().zip(sorted.iter().skip(1)) {
        let (a, b) = (version(older), version(newer));
        assert!(a.precedence(&b).is_lt(), "{older} < {newer}");
        assert!(b.precedence(&a).is_gt(), "{newer} > {older}");
    }
}

#[test]
fn a_range_holds_the_versions_npm_gives_it() {
    for (range, version, expected) in [
        ("^0.1.0", "0.1.0", true),
        ("^0.1.0", "0.1.9", true),
        ("^0.1.0", "0.2.0", false),
        ("^0.1.0", "0.0.9", false),
        ("^0.0.3", "0.0.4", false),
        ("^1.2.3", "1.9.0", true),
        ("^1.2.3", "2.0.0-alpha", false),
        ("~1.2.3", "1.2.9", true),
        ("~1.2.3", "1.3.0", false),
        ("1.2.3", "1.2.3", true),
        ("=1.2.3", "1.2.4", false),
        (">=0.1.0 <0.3.0", "0.2.5", true),
        (">=0.1.0 <0.3.0", "0.3.0", false),
        (">0.1.0", "0.1.0", false),
        ("<=0.1.0", "0.1.0", true),
        ("^0.1.0 || ^1.0.0", "1.4.0", true),
        ("^0.1.0 || ^1.0.0", "0.5.0", false),
        ("*", "7.0.0", true),
    ] {
        assert!(VersionRange::parse(range).is_some(), "{range}");
        let satisfied = satisfies_range(version, range);
        assert_eq!(satisfied, expected, "{range} with {version}");
    }
}

#[test]
fn refuses_ranges_outside_the_supported_grammar() {
    for bad in [
        "",
        "latest",
        "^0.1",
        "1.x",
        ">= 1.0.0",
        "^1.0.0 ||",
        "file:../sdk",
    ] {
        assert!(VersionRange::parse(bad).is_none(), "{bad}");
        assert!(!satisfies_range("1.0.0", bad), "{bad}");
    }
}
