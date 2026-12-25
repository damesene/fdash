//! Writes JSON, with the text `JSON.stringify` gives.

use std::fmt::Write as _;

use crate::number::number_text;
use crate::text::WireText;
use crate::value::Json;

/// Where a value is written, piece by piece: as text, or as a [`Json`] value for validation.
pub trait JsonSink {
    fn null(&mut self);
    fn bool(&mut self, value: bool);
    fn number(&mut self, value: f64);
    /// A whole number that JavaScript holds exactly (up to 2^53).
    fn integer(&mut self, value: i64);
    fn text(&mut self, text: &WireText);
    fn str(&mut self, text: &str);
    fn begin_list(&mut self);
    fn end_list(&mut self);
    fn begin_object(&mut self);
    fn key(&mut self, key: &WireText);
    fn str_key(&mut self, key: &str);
    fn end_object(&mut self);
}

/// Writes JSON text.
#[derive(Debug, Default)]
pub struct TextSink {
    text: String,
    /// Whether a comma goes before the next value or key.
    comma: bool,
}

impl TextSink {
    pub fn finish(self) -> String {
        self.text
    }

    fn separate(&mut self) {
        if self.comma {
            self.text.push(',');
        }
        self.comma = true;
    }

    fn begin(&mut self, bracket: char) {
        self.separate();
        self.text.push(bracket);
        self.comma = false;
    }

    fn end(&mut self, bracket: char) {
        self.text.push(bracket);
        self.comma = true;
    }

    fn after_key(&mut self) {
        self.text.push(':');
        self.comma = false;
    }

    fn quoted(&mut self, text: &WireText) {
        if let Some(unicode) = text.as_str() {
            return self.quoted_str(unicode);
        }
        self.text.push('"');
        for unit in char::decode_utf16(text.units()) {
            match unit {
                Ok(character) => self.escaped(character.encode_utf8(&mut [0; 4])),
                Err(lone) => self.unicode_escape(lone.unpaired_surrogate()),
            }
        }
        self.text.push('"');
    }

    fn quoted_str(&mut self, text: &str) {
        self.text.push('"');
        self.escaped(text);
        self.text.push('"');
    }

    fn escaped(&mut self, text: &str) {
        let mut rest = text;
        while let Some(at) = rest
            .bytes()
            .position(|byte| matches!(byte, b'"' | b'\\' | 0..=0x1f))
        {
            let (plain, special) = rest.split_at(at);
            self.text.push_str(plain);
            let mut characters = special.chars();
            match characters.next() {
                Some('\u{8}') => self.text.push_str("\\b"),
                Some('\u{c}') => self.text.push_str("\\f"),
                Some('\n') => self.text.push_str("\\n"),
                Some('\r') => self.text.push_str("\\r"),
                Some('\t') => self.text.push_str("\\t"),
                Some(character @ ('"' | '\\')) => {
                    self.text.push('\\');
                    self.text.push(character);
                }
                Some(control) => self.unicode_escape(control as u16),
                None => {}
            }
            rest = characters.as_str();
        }
        self.text.push_str(rest);
    }

    fn unicode_escape(&mut self, unit: u16) {
        // Writing to a `String` cannot fail.
        let _ = write!(self.text, "\\u{unit:04x}");
    }
}

impl JsonSink for TextSink {
    fn null(&mut self) {
        self.separate();
        self.text.push_str("null");
    }

    fn bool(&mut self, value: bool) {
        self.separate();
        self.text.push_str(if value { "true" } else { "false" });
    }

    fn number(&mut self, value: f64) {
        if !value.is_finite() {
            return self.null();
        }
        self.separate();
        self.text.push_str(&number_text(value));
    }

    fn integer(&mut self, value: i64) {
        self.separate();
        let _ = write!(self.text, "{value}");
    }

    fn text(&mut self, text: &WireText) {
        self.separate();
        self.quoted(text);
    }

    fn str(&mut self, text: &str) {
        self.separate();
        self.quoted_str(text);
    }

    fn begin_list(&mut self) {
        self.begin('[');
    }

    fn end_list(&mut self) {
        self.end(']');
    }

    fn begin_object(&mut self) {
        self.begin('{');
    }

    fn key(&mut self, key: &WireText) {
        self.separate();
        self.quoted(key);
        self.after_key();
    }

    fn str_key(&mut self, key: &str) {
        self.separate();
        self.quoted_str(key);
        self.after_key();
    }

    fn end_object(&mut self) {
        self.end('}');
    }
}

/// Builds a [`Json`] value.
#[derive(Debug, Default)]
pub struct ValueSink {
    done: Json,
    open: Vec<Open>,
}

#[derive(Debug)]
enum Open {
    List(Vec<Json>),
    Object(Vec<(WireText, Json)>, WireText),
}

impl ValueSink {
    pub fn finish(self) -> Json {
        self.done
    }

    fn add(&mut self, value: Json) {
        match self.open.last_mut() {
            None => self.done = value,
            Some(Open::List(items)) => items.push(value),
            Some(Open::Object(entries, key)) => entries.push((std::mem::take(key), value)),
        }
    }

    fn close(&mut self) {
        match self.open.pop() {
            Some(Open::List(items)) => self.add(Json::List(items)),
            Some(Open::Object(entries, _)) => {
                self.add(Json::Object(entries.into_iter().collect()));
            }
            None => {}
        }
    }
}

impl JsonSink for ValueSink {
    fn null(&mut self) {
        self.add(Json::Null);
    }

    fn bool(&mut self, value: bool) {
        self.add(Json::Bool(value));
    }

    fn number(&mut self, value: f64) {
        self.add(Json::Number(value));
    }

    fn integer(&mut self, value: i64) {
        self.add(Json::Number(crate::number::from_integer(value)));
    }

    fn text(&mut self, text: &WireText) {
        self.add(Json::Text(text.clone()));
    }

    fn str(&mut self, text: &str) {
        self.add(text.into());
    }

    fn begin_list(&mut self) {
        self.open.push(Open::List(Vec::new()));
    }

    fn end_list(&mut self) {
        self.close();
    }

    fn begin_object(&mut self) {
        self.open
            .push(Open::Object(Vec::new(), WireText::default()));
    }

    fn key(&mut self, key: &WireText) {
        if let Some(Open::Object(_, next)) = self.open.last_mut() {
            *next = key.clone();
        }
    }

    fn str_key(&mut self, key: &str) {
        if let Some(Open::Object(_, next)) = self.open.last_mut() {
            *next = key.into();
        }
    }

    fn end_object(&mut self) {
        self.close();
    }
}
