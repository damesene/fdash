//! Counterpart of `apps/server/src/test-support/built-entries.ts`: whether the Node code that a test starts is
//! the one in the sources. A stale or broken build fails in ways that do not name their cause.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

pub(crate) fn repository() -> PathBuf {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let root = std::path::absolute(root).expect("a path");
    // Node's permission model compares paths as texts.
    root.components().collect()
}

/// Panics with what to do when `tsc -b` has not built these folders as they are now.
#[track_caller]
pub(crate) fn assert_built(folders: &[&str]) {
    let wrong: Vec<String> = folders
        .iter()
        .filter_map(|folder| Some(format!("{folder} {}", problem(&repository().join(folder))?)))
        .collect();
    assert!(
        wrong.is_empty(),
        "run `pnpm exec tsc -b` first, this test starts its output: {}",
        wrong.join(", ")
    );
}

/// What is wrong with the build in `folder`, which `tsc` describes in a file of its own.
fn problem(folder: &Path) -> Option<&'static str> {
    let record = folder.join("dist/.tsbuildinfo");
    let (Ok(built), Ok(text)) = (modified(&record), fs::read_to_string(&record)) else {
        return Some("is not built");
    };
    // `tsc` writes its output also when it has found errors.
    let failed = ["\"semanticDiagnosticsPerFile\":", "\"errors\":true"];
    if failed.iter().any(|sign| text.contains(sign)) {
        return Some("was built with type errors");
    }
    let newest = newest_source(&folder.join("src")).expect("the sources can be read");
    (newest > built).then_some("is older than its sources")
}

fn modified(path: &Path) -> std::io::Result<SystemTime> {
    fs::metadata(path)?.modified()
}

fn newest_source(folder: &Path) -> std::io::Result<SystemTime> {
    let mut newest = SystemTime::UNIX_EPOCH;
    for entry in fs::read_dir(folder)? {
        let path = entry?.path();
        if path.is_dir() {
            newest = newest.max(newest_source(&path)?);
        } else if path.extension().is_some_and(|extension| extension == "ts") {
            newest = newest.max(modified(&path)?);
        }
    }
    Ok(newest)
}

#[test]
fn a_build_that_is_missing_old_or_broken_is_told() {
    let folder = tempfile::tempdir().expect("a folder");
    let path = |name: &str| folder.path().join(name);
    fs::create_dir_all(path("src/inner")).expect("a folder");
    fs::write(path("src/inner/a.ts"), "").expect("a file");
    assert_eq!(problem(folder.path()), Some("is not built"));

    fs::create_dir(path("dist")).expect("a folder");
    let record = path("dist/.tsbuildinfo");
    fs::write(&record, r#"{"version":"6"}"#).expect("a file");
    let source = modified(&path("src/inner/a.ts")).expect("a time");
    let build_at = |time| {
        let file = fs::File::options().write(true).open(&record);
        file.expect("a file").set_modified(time).expect("a time");
    };
    let second = std::time::Duration::from_secs(1);
    build_at(source - second);
    assert_eq!(problem(folder.path()), Some("is older than its sources"));
    build_at(source + second);
    assert_eq!(problem(folder.path()), None);

    fs::write(&record, r#"{"semanticDiagnosticsPerFile":[[1,[]]]}"#).expect("a file");
    build_at(source + second);
    assert_eq!(problem(folder.path()), Some("was built with type errors"));
}
