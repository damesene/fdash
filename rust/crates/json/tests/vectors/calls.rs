//! Replays files of function calls. The tests of other crates include this file and `files.rs`.

use std::collections::HashMap;

use fdash_json::Json;

use crate::files::{folder, lines, text};

/// Expects `answer` to give for each call of the file what the TypeScript function gave.
pub(crate) fn replay(file: &str, answer: impl Fn(&str, &Json) -> Json) {
    let cases = lines(&folder(file));
    let mut wrong = 0;
    let mut first_wrong = String::new();
    for case in &cases {
        let [name, input, expected] = case.as_slice() else {
            panic!("not a call: {case:?}");
        };
        let name = text(name);
        let output = answer(&name, input);
        if !same(&output, expected) {
            wrong += 1;
            let shown = format!(
                "\n{name} {}\n  rust       {}\n  typescript {}",
                input.to_text(),
                output.to_text(),
                expected.to_text()
            );
            if wrong <= 12 {
                first_wrong.push_str(&shown);
            }
        }
    }
    assert_ne!(cases.len(), 0);
    assert_eq!(wrong, 0, "of {} calls differ:{first_wrong}", cases.len());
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
