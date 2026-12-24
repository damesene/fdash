//! Reads the vector files, `rust/vectors`.

use std::fs;
use std::path::{Path, PathBuf};

use fdash_json::Json;

pub(crate) fn folder(name: &str) -> PathBuf {
    [env!("CARGO_MANIFEST_DIR"), "../../vectors", name]
        .iter()
        .collect()
}

/// The lines of one file, each a JSON list.
pub(crate) fn lines(path: &Path) -> Vec<Vec<Json>> {
    let text =
        fs::read_to_string(path).unwrap_or_else(|error| panic!("{}: {error}", path.display()));
    let line = |line: &str| match Json::parse(line) {
        Ok(Json::List(items)) => items,
        other => panic!("{}: {line}: {other:?}", path.display()),
    };
    text.lines().map(line).collect()
}

pub(crate) fn text(json: &Json) -> String {
    match json {
        Json::Text(text) => text.to_string_lossy().into_owned(),
        _ => panic!("not a text: {json:?}"),
    }
}
