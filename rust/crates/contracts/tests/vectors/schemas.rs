//! What zod answers for a value, and what the tables and generated types make of it.

use std::collections::{HashMap, HashSet};
use std::fs;

use fdash_contracts::{Issue, Json, Normalize, Schema, Wire, parse_with};

use crate::calls::same;
use crate::files::{folder, lines, text};
use crate::generated::{PATTERNS, SCHEMAS};

/// Reads the value as the schema's type and writes it again, both ways a type is written.
pub(crate) fn rewrite<T: Wire>(schema: &'static Schema, json: Json) -> Result<Json, Vec<Issue>> {
    let value: T = parse_with(schema, json)?;
    let json = value.to_json();
    assert_eq!(Json::parse(&value.to_json_text()).as_ref(), Ok(&json));
    Ok(json)
}

#[test]
fn every_exported_pattern_compiles() {
    for pattern in PATTERNS {
        assert!(pattern.regex().is_some(), "{}", pattern.source());
    }
}

#[test]
fn every_schema_answers_as_zod() {
    let schemas: HashMap<&str, (&'static Schema, Normalize)> = SCHEMAS
        .iter()
        .map(|(key, schema, rewrite)| (*key, (*schema, *rewrite)))
        .collect();
    let mut seen = HashSet::new();
    let mut wrong = Vec::new();
    let mut count = 0;
    let files = fs::read_dir(folder("contracts")).expect("the vectors are in the repository");
    for file in files {
        for case in lines(&file.expect("a file").path()) {
            let [key, input, rest @ ..] = case.as_slice() else {
                panic!("a line without a value");
            };
            let key = text(key);
            let (schema, rewrite) = schemas[key.as_str()];
            let expected = match rest {
                [] => Ok(input),
                [output] => Ok(output),
                [_, issues] => Err(issues),
                _ => panic!("a line with too much"),
            };
            count += 1;
            let result = rewrite(schema, input.clone());
            let equal = match (&result, expected) {
                (Ok(output), Ok(expected)) => same(output, expected),
                (Err(issues), Err(expected)) => issue_list(issues) == *expected,
                _ => false,
            };
            if !equal {
                wrong.push(format!(
                    "{key} {}\n  {result:?}\n  {expected:?}",
                    input.to_text()
                ));
            }
            seen.insert(key);
        }
    }
    println!("{count} values of {} schemas", seen.len());
    assert!(
        wrong.is_empty(),
        "{} of {count} differ:\n{}",
        wrong.len(),
        wrong[..wrong.len().min(12)].join("\n")
    );
    assert_eq!(seen.len(), SCHEMAS.len(), "every schema has vectors");
}

fn issue_list(issues: &[Issue]) -> Json {
    let pair = |issue: &Issue| {
        Json::List(vec![
            Json::from(issue.path.as_str()),
            Json::from(issue.message.as_str()),
        ])
    };
    Json::List(issues.iter().map(pair).collect())
}
