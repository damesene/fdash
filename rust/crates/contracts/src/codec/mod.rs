//! No counterpart: reading and writing the generated types.

mod values;

use std::fmt;

use crate::json::{Json, JsonSink, TextSink, ValueSink};
use crate::schema::{Issue, Literal, Schema};
use crate::text::WireText;

/// A value that its schema accepted does not fit the generated type: a bug in the generator.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReadError {
    pub expected: &'static str,
}

impl fmt::Display for ReadError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "the checked value is not {}", self.expected)
    }
}

impl std::error::Error for ReadError {}

/// A type of the contracts and the JSON it is on the wire.
pub trait Wire: Sized {
    /// Makes the value from JSON that the type's schema has accepted: fills in defaults, leaves out
    /// unknown fields.
    fn read(json: Json) -> Result<Self, ReadError>;

    fn write<S: JsonSink>(&self, sink: &mut S);

    fn to_json_text(&self) -> String {
        let mut sink = TextSink::default();
        self.write(&mut sink);
        sink.finish()
    }

    fn to_json(&self) -> Json {
        let mut sink = ValueSink::default();
        self.write(&mut sink);
        sink.finish()
    }
}

/// A [`Wire`] type with a schema of its own.
pub trait Contract: Wire {
    const SCHEMA: &'static Schema;

    /// Checks `json` and makes the type from it.
    fn parse(json: Json) -> Result<Self, Vec<Issue>> {
        parse_with(Self::SCHEMA, json)
    }
}

/// [`Contract::parse`] for a type that several schemas share (a text, a list).
pub fn parse_with<T: Wire>(schema: &'static Schema, json: Json) -> Result<T, Vec<Issue>> {
    let issues = schema.check(Some(&json));
    if !issues.is_empty() {
        return Err(issues);
    }
    T::read(json).map_err(|error| {
        vec![Issue {
            path: String::new(),
            message: error.to_string(),
        }]
    })
}

/// [`normalize`] for one type, as a value of a table.
pub type Normalize = fn(&'static Schema, Json) -> Result<Json, Vec<Issue>>;

/// Checks `json` and answers what the type makes of it: defaults filled in, unknown fields left out.
pub fn normalize<T: Wire>(schema: &'static Schema, json: Json) -> Result<Json, Vec<Issue>> {
    parse_with::<T>(schema, json).map(|value| value.to_json())
}

/// The fields of an object while a type is read from them.
pub(crate) struct Fields {
    entries: std::vec::IntoIter<(WireText, Json)>,
    /// Fields met while looking for another one.
    passed: Vec<(WireText, Json)>,
}

impl Fields {
    pub(crate) fn of(json: Json) -> Result<Self, ReadError> {
        match json {
            Json::Object(object) => Ok(Self {
                entries: object.into_iter(),
                passed: Vec::new(),
            }),
            _ => Err(ReadError {
                expected: "an object",
            }),
        }
    }

    /// Takes a field out. Most objects come in the schema's order, so this looks ahead first.
    pub(crate) fn take(&mut self, name: &'static str) -> Option<Json> {
        if let Some(at) = self.passed.iter().position(|(key, _)| *key == name) {
            return Some(self.passed.swap_remove(at).1);
        }
        for (key, value) in self.entries.by_ref() {
            if key == name {
                return Some(value);
            }
            self.passed.push((key, value));
        }
        None
    }

    pub(crate) fn required<T: Wire>(&mut self, name: &'static str) -> Result<T, ReadError> {
        self.take(name)
            .ok_or(ReadError { expected: name })
            .and_then(T::read)
    }

    pub(crate) fn optional<T: Wire>(&mut self, name: &'static str) -> Result<Option<T>, ReadError> {
        self.take(name).map(T::read).transpose()
    }

    /// A field with a default, given as JSON text by the generator.
    pub(crate) fn or_default<T: Wire>(
        &mut self,
        name: &'static str,
        default: &'static str,
    ) -> Result<T, ReadError> {
        let value = match self.take(name) {
            Some(value) => value,
            None => Json::parse(default).map_err(|_| ReadError { expected: name })?,
        };
        T::read(value)
    }
}

impl Literal {
    pub(crate) fn write<S: JsonSink>(self, sink: &mut S) {
        match self {
            Self::Text(text) => sink.str(text),
            Self::Number(number) => sink.number(number),
            Self::Bool(value) => sink.bool(value),
        }
    }
}

/// Whether the field `tag` of `json` has one of the values.
pub(crate) fn has_tag(json: &Json, tag: &str, values: &[Literal]) -> bool {
    let named = json.as_object().and_then(|object| object.get(tag));
    named.is_some_and(|named| values.iter().any(|value| value.equals(named)))
}
