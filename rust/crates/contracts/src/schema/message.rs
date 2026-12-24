//! Counterpart of zod's English messages (`zod/v4/locales/en.js`).

use super::{Bound, Literal};
use crate::json::{Json, JsonSink, TextSink};
use crate::text::WireText;

/// What is measured by a limit.
#[derive(Debug, Clone, Copy)]
pub(super) enum Subject {
    Characters,
    Items,
    Number,
    WholeNumber,
}

/// A value on the wrong side of a limit; `inclusive` says whether the limit itself is allowed.
pub(super) fn out_of_range(bound: Bound, subject: Subject, inclusive: bool, limit: &str) -> String {
    let (size, sign) = match bound {
        Bound::Min => ("small", '>'),
        Bound::Max => ("big", '<'),
    };
    let limit = format!("{sign}{}{limit}", if inclusive { "=" } else { "" });
    let expected = match subject {
        Subject::Characters => format!("string to have {limit} characters"),
        Subject::Items => format!("array to have {limit} items"),
        Subject::Number => format!("number to be {limit}"),
        Subject::WholeNumber => format!("int to be {limit}"),
    };
    format!("Too {size}: expected {expected}")
}

pub(super) fn wrong_type(expected: &str, value: Option<&Json>) -> String {
    format!(
        "Invalid input: expected {expected}, received {}",
        type_name(value)
    )
}

fn type_name(value: Option<&Json>) -> &'static str {
    match value {
        None => "undefined",
        Some(Json::Null) => "null",
        Some(Json::Bool(_)) => "boolean",
        Some(Json::Number(_)) => "number",
        Some(Json::Text(_)) => "string",
        Some(Json::List(_)) => "array",
        Some(Json::Object(_)) => "object",
    }
}

pub(super) fn wrong_value(values: &[Literal]) -> String {
    let quoted = |value: &Literal| match value {
        Literal::Text(text) => format!("\"{text}\""),
        _ => plain(value),
    };
    let names: Vec<String> = values.iter().map(quoted).collect();
    match names.as_slice() {
        [name] => format!("Invalid input: expected {name}"),
        _ => format!("Invalid option: expected one of {}", names.join("|")),
    }
}

/// Here zod quotes numbers and booleans too.
pub(super) fn wrong_tag<'a>(values: impl Iterator<Item = &'a Literal>) -> String {
    let names: Vec<String> = values.map(|value| format!("'{}'", plain(value))).collect();
    format!(
        "Invalid discriminator value. Expected {}",
        names.join(" | ")
    )
}

fn plain(value: &Literal) -> String {
    match value {
        Literal::Text(text) => (*text).to_owned(),
        Literal::Number(number) => number_text(*number),
        Literal::Bool(value) => value.to_string(),
    }
}

pub(super) fn unrecognized(keys: &[&WireText]) -> String {
    let names: Vec<String> = keys
        .iter()
        .map(|key| format!("\"{}\"", key.to_string_lossy()))
        .collect();
    let plural = if keys.len() > 1 { "s" } else { "" };
    format!("Unrecognized key{plural}: {}", names.join(", "))
}

/// A number as JavaScript writes it.
pub(crate) fn number_text(number: f64) -> String {
    let mut sink = TextSink::default();
    sink.number(number);
    sink.finish()
}
