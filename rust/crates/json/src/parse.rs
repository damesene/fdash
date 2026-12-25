//! Reads JSON text, with the results of `JSON.parse`.

use std::fmt;

use crate::object::JsonObject;
use crate::text::WireText;
use crate::value::Json;

/// Deepest nesting of lists and objects that is read. JavaScript has no limit of its own; no message
/// of fdash comes near this one, and it keeps the stack bounded (ADR-0040, 8).
pub const MAX_JSON_DEPTH: usize = 512;

/// A text that is not JSON.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct JsonError {
    pub offset: usize,
}

impl fmt::Display for JsonError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "invalid JSON at byte {}", self.offset)
    }
}

impl std::error::Error for JsonError {}

pub(crate) fn parse(text: &str) -> Result<Json, JsonError> {
    let mut parser = Parser {
        text,
        at: 0,
        depth: 0,
    };
    let value = parser.value()?;
    parser.space();
    if parser.at == text.len() {
        Ok(value)
    } else {
        Err(parser.error())
    }
}

struct Parser<'a> {
    text: &'a str,
    at: usize,
    depth: usize,
}

impl Parser<'_> {
    fn error(&self) -> JsonError {
        JsonError { offset: self.at }
    }

    fn peek(&self) -> Option<u8> {
        self.text.as_bytes().get(self.at).copied()
    }

    fn space(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.at += 1;
        }
    }

    /// Reads `byte` when it comes next.
    fn take(&mut self, byte: u8) -> bool {
        let found = self.peek() == Some(byte);
        self.at += usize::from(found);
        found
    }

    fn expect(&mut self, byte: u8) -> Result<(), JsonError> {
        if self.take(byte) {
            Ok(())
        } else {
            Err(self.error())
        }
    }

    fn word(&mut self, word: &str, value: Json) -> Result<Json, JsonError> {
        let rest = self.text.as_bytes().get(self.at..).unwrap_or_default();
        if !rest.starts_with(word.as_bytes()) {
            return Err(self.error());
        }
        self.at += word.len();
        Ok(value)
    }

    fn value(&mut self) -> Result<Json, JsonError> {
        self.space();
        match self.peek() {
            Some(b'"') => self.text().map(Json::Text),
            Some(b'{') => self.nested(Self::object),
            Some(b'[') => self.nested(Self::list),
            Some(b't') => self.word("true", Json::Bool(true)),
            Some(b'f') => self.word("false", Json::Bool(false)),
            Some(b'n') => self.word("null", Json::Null),
            _ => self.number(),
        }
    }

    fn nested(
        &mut self,
        read: fn(&mut Self) -> Result<Json, JsonError>,
    ) -> Result<Json, JsonError> {
        if self.depth == MAX_JSON_DEPTH {
            return Err(self.error());
        }
        self.depth += 1;
        self.at += 1;
        let value = read(self)?;
        self.depth -= 1;
        Ok(value)
    }

    fn list(&mut self) -> Result<Json, JsonError> {
        let mut items = Vec::new();
        self.space();
        if self.take(b']') {
            return Ok(Json::List(items));
        }
        loop {
            items.push(self.value()?);
            self.space();
            if self.take(b']') {
                return Ok(Json::List(items));
            }
            self.expect(b',')?;
        }
    }

    fn object(&mut self) -> Result<Json, JsonError> {
        let mut entries = Vec::new();
        self.space();
        if self.take(b'}') {
            return Ok(Json::Object(JsonObject::default()));
        }
        loop {
            self.space();
            let key = self.text()?;
            self.space();
            self.expect(b':')?;
            entries.push((key, self.value()?));
            self.space();
            if self.take(b'}') {
                return Ok(Json::Object(entries.into_iter().collect()));
            }
            self.expect(b',')?;
        }
    }

    fn digits(&mut self) -> Result<(), JsonError> {
        let start = self.at;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.at += 1;
        }
        if self.at == start {
            Err(self.error())
        } else {
            Ok(())
        }
    }

    fn number(&mut self) -> Result<Json, JsonError> {
        let start = self.at;
        self.take(b'-');
        if !self.take(b'0') {
            self.digits()?;
        }
        if self.take(b'.') {
            self.digits()?;
        }
        if self.take(b'e') || self.take(b'E') {
            if !self.take(b'+') {
                self.take(b'-');
            }
            self.digits()?;
        }
        // Too large a number is infinite, as in JavaScript.
        let number = self
            .text
            .get(start..self.at)
            .and_then(|digits| digits.parse().ok());
        number.map(Json::Number).ok_or_else(|| self.error())
    }

    /// Reads a string that starts with its quote.
    fn text(&mut self) -> Result<WireText, JsonError> {
        self.expect(b'"')?;
        let start = self.at;
        self.plain();
        if self.peek() == Some(b'"') {
            let text = self.text.get(start..self.at).ok_or_else(|| self.error())?;
            self.at += 1;
            return Ok(text.into());
        }
        self.escaped_text(start)
    }

    /// Moves to the next quote, backslash or control character.
    fn plain(&mut self) {
        let rest = self.text.as_bytes().get(self.at..).unwrap_or_default();
        let end = rest
            .iter()
            .position(|byte| matches!(byte, b'"' | b'\\' | 0..=0x1f));
        self.at += end.unwrap_or(rest.len());
    }

    /// The rest of a string with an escape; `start` is the offset after its quote.
    fn escaped_text(&mut self, start: usize) -> Result<WireText, JsonError> {
        let mut text = String::new();
        // Units instead of `text` from the first surrogate escape on, because its partner may follow.
        let mut units: Option<Vec<u16>> = None;
        let mut from = start;
        loop {
            let plain = self.text.get(from..self.at).ok_or_else(|| self.error())?;
            match &mut units {
                Some(units) => units.extend(plain.encode_utf16()),
                None => text.push_str(plain),
            }
            if self.take(b'"') {
                return Ok(units.map_or_else(|| text.into(), |units| WireText::from_utf16(&units)));
            }
            self.expect(b'\\')?;
            let unit = self.escape()?;
            match (&mut units, char::from_u32(u32::from(unit))) {
                (Some(units), _) => units.push(unit),
                (None, Some(character)) => text.push(character),
                (None, None) => {
                    let mut started: Vec<u16> = text.encode_utf16().collect();
                    started.push(unit);
                    units = Some(started);
                }
            }
            from = self.at;
            self.plain();
        }
    }

    /// The UTF-16 unit of an escape, read after its backslash.
    fn escape(&mut self) -> Result<u16, JsonError> {
        let unit = match self.peek() {
            Some(b'"') => 0x22,
            Some(b'\\') => 0x5c,
            Some(b'/') => 0x2f,
            Some(b'b') => 0x08,
            Some(b'f') => 0x0c,
            Some(b'n') => 0x0a,
            Some(b'r') => 0x0d,
            Some(b't') => 0x09,
            Some(b'u') => {
                self.at += 1;
                return self.hex4();
            }
            _ => return Err(self.error()),
        };
        self.at += 1;
        Ok(unit)
    }

    fn hex4(&mut self) -> Result<u16, JsonError> {
        let digits = self.text.get(self.at..self.at + 4).unwrap_or_default();
        // `from_str_radix` would also accept a sign.
        if digits.len() != 4 || !digits.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(self.error());
        }
        let unit = u16::from_str_radix(digits, 16).map_err(|_| self.error())?;
        self.at += 4;
        Ok(unit)
    }
}
