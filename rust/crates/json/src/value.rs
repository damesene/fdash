//! No counterpart: the JSON values of JavaScript, which `serde_json` cannot hold (lone surrogates).

use crate::object::JsonObject;
use crate::parse::{self, JsonError};
use crate::text::WireText;
use crate::write::{JsonSink, TextSink};

/// A JSON value with the meaning JavaScript gives it: numbers are `f64`, text is [`WireText`], a
/// key appears once.
#[derive(Debug, Clone, PartialEq, Default)]
pub enum Json {
    #[default]
    Null,
    Bool(bool),
    Number(f64),
    Text(WireText),
    List(Vec<Json>),
    Object(JsonObject),
}

impl Json {
    /// Reads a JSON text as `JSON.parse` does.
    pub fn parse(text: &str) -> Result<Self, JsonError> {
        parse::parse(text)
    }

    /// The JSON text as `JSON.stringify` writes it.
    pub fn to_text(&self) -> String {
        let mut sink = TextSink::default();
        self.write_to(&mut sink);
        sink.finish()
    }

    /// Writes the value to `sink`.
    pub fn write_to<S: JsonSink>(&self, sink: &mut S) {
        match self {
            Self::Null => sink.null(),
            Self::Bool(value) => sink.bool(*value),
            Self::Number(value) => sink.number(*value),
            Self::Text(text) => sink.text(text),
            Self::List(items) => {
                sink.begin_list();
                for item in items {
                    item.write_to(sink);
                }
                sink.end_list();
            }
            Self::Object(object) => {
                sink.begin_object();
                for (key, value) in object {
                    sink.key(key);
                    value.write_to(sink);
                }
                sink.end_object();
            }
        }
    }

    pub fn as_text(&self) -> Option<&WireText> {
        match self {
            Self::Text(text) => Some(text),
            _ => None,
        }
    }

    pub fn as_number(&self) -> Option<f64> {
        match self {
            Self::Number(number) => Some(*number),
            _ => None,
        }
    }

    pub fn as_object(&self) -> Option<&JsonObject> {
        match self {
            Self::Object(object) => Some(object),
            _ => None,
        }
    }
}

impl From<&str> for Json {
    fn from(text: &str) -> Self {
        Self::Text(text.into())
    }
}

impl From<String> for Json {
    fn from(text: String) -> Self {
        Self::Text(text.into())
    }
}

impl From<WireText> for Json {
    fn from(text: WireText) -> Self {
        Self::Text(text)
    }
}

impl From<u32> for Json {
    fn from(number: u32) -> Self {
        Self::Number(number.into())
    }
}
