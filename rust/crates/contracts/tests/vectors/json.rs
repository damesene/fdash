//! How JavaScript reads and writes JSON.

use fdash_contracts::{Json, MAX_JSON_DEPTH};

use crate::files::{folder, lines, text};

#[test]
fn json_is_read_and_written_as_in_javascript() {
    let mut count = 0;
    for case in lines(&folder("json.jsonl")) {
        let [Json::Text(input), output] = case.as_slice() else {
            panic!("not a pair: {case:?}");
        };
        let Some(source) = input.as_str() else {
            continue;
        };
        let written = Json::parse(source).ok().map(|json| json.to_text());
        let expected = (*output != Json::Null).then(|| text(output));
        assert_eq!(written, expected, "{source:?}");
        count += 1;
    }
    println!("{count} texts");
    assert!(count > 0);
}

#[test]
fn json_nested_too_deeply_is_refused_and_not_a_crash() {
    let nested = |depth: usize| "[".repeat(depth) + &"]".repeat(depth);
    assert!(Json::parse(&nested(MAX_JSON_DEPTH)).is_ok());
    assert!(Json::parse(&nested(MAX_JSON_DEPTH + 1)).is_err());
    assert!(Json::parse(&"[".repeat(1_000_000)).is_err());
}

#[test]
fn a_key_that_would_replace_the_prototype_is_left_out() {
    let json = Json::parse(r#"{"a":1,"__proto__":{"b":2}}"#).expect("valid JSON");
    assert_eq!(json.to_text(), r#"{"a":1}"#);
}
