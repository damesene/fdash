//! Reads the vector files, `rust/vectors`.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use fdash_contracts::Json;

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

/// Equal apart from the order of the keys, which means nothing: the types write fixed values first.
pub(crate) fn same(left: &Json, right: &Json) -> bool {
    match (left, right) {
        (Json::List(left), Json::List(right)) => {
            left.len() == right.len()
                && left
                    .iter()
                    .zip(right)
                    .all(|(left, right)| same(left, right))
        }
        (Json::Object(left), Json::Object(right)) => {
            let right: HashMap<_, _> = right.iter().map(|(key, value)| (key, value)).collect();
            left.len() == right.len()
                && left
                    .iter()
                    .all(|(key, value)| right.get(key).is_some_and(|other| same(value, other)))
        }
        _ => left == right,
    }
}
