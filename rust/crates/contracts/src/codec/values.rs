//! No counterpart: the plain types that fields of the generated types have.

use super::{ReadError, Wire};
use crate::json::{Json, JsonSink, Record};
use crate::number;
use crate::schema::WebUrl;
use crate::text::WireText;

/// The `null` of a method without a result.
impl Wire for () {
    fn read(json: Json) -> Result<Self, ReadError> {
        if json == Json::Null {
            Ok(())
        } else {
            Err(ReadError { expected: "null" })
        }
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        sink.null();
    }
}

impl Wire for Json {
    fn read(json: Json) -> Result<Self, ReadError> {
        Ok(json)
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        self.write_to(sink);
    }
}

impl Wire for WireText {
    fn read(json: Json) -> Result<Self, ReadError> {
        match json {
            Json::Text(text) => Ok(text),
            _ => Err(ReadError { expected: "a text" }),
        }
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        sink.text(self);
    }
}

impl Wire for String {
    fn read(json: Json) -> Result<Self, ReadError> {
        WireText::read(json)?.into_string().map_err(|_| ReadError {
            expected: "Unicode text",
        })
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        sink.str(self);
    }
}

impl Wire for WebUrl {
    fn read(json: Json) -> Result<Self, ReadError> {
        Self::parse(&String::read(json)?).ok_or(ReadError { expected: "a URL" })
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        sink.str(self);
    }
}

impl Wire for bool {
    fn read(json: Json) -> Result<Self, ReadError> {
        match json {
            Json::Bool(value) => Ok(value),
            _ => Err(ReadError {
                expected: "a boolean",
            }),
        }
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        sink.bool(*self);
    }
}

impl Wire for f64 {
    fn read(json: Json) -> Result<Self, ReadError> {
        json.as_number().ok_or(ReadError {
            expected: "a number",
        })
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        sink.number(*self);
    }
}

impl Wire for i64 {
    fn read(json: Json) -> Result<Self, ReadError> {
        json.as_number()
            .and_then(number::to_integer)
            .ok_or(ReadError {
                expected: "a whole number",
            })
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        sink.integer(*self);
    }
}

impl Wire for u64 {
    fn read(json: Json) -> Result<Self, ReadError> {
        let number = i64::read(json)?;
        Self::try_from(number).map_err(|_| ReadError {
            expected: "a whole number from 0",
        })
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        // Sizes and times end far below 2^63.
        sink.integer(i64::try_from(*self).unwrap_or(i64::MAX));
    }
}

/// `null` is `None`; a missing field is handled by its object.
impl<T: Wire> Wire for Option<T> {
    fn read(json: Json) -> Result<Self, ReadError> {
        match json {
            Json::Null => Ok(None),
            value => T::read(value).map(Some),
        }
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        match self {
            None => sink.null(),
            Some(value) => value.write(sink),
        }
    }
}

impl<T: Wire> Wire for Box<T> {
    fn read(json: Json) -> Result<Self, ReadError> {
        T::read(json).map(Self::new)
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        (**self).write(sink);
    }
}

impl<T: Wire> Wire for Vec<T> {
    fn read(json: Json) -> Result<Self, ReadError> {
        match json {
            Json::List(items) => items.into_iter().map(T::read).collect(),
            _ => Err(ReadError { expected: "a list" }),
        }
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        sink.begin_list();
        for item in self {
            item.write(sink);
        }
        sink.end_list();
    }
}

impl<A: Wire, B: Wire> Wire for (A, B) {
    fn read(json: Json) -> Result<Self, ReadError> {
        let expected = ReadError { expected: "a pair" };
        let Json::List(items) = json else {
            return Err(expected);
        };
        let mut items = items.into_iter();
        let mut next = || items.next().ok_or(expected);
        Ok((A::read(next()?)?, B::read(next()?)?))
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        sink.begin_list();
        self.0.write(sink);
        self.1.write(sink);
        sink.end_list();
    }
}

impl<T: Wire> Wire for Record<T> {
    fn read(json: Json) -> Result<Self, ReadError> {
        let Json::Object(object) = json else {
            return Err(ReadError {
                expected: "an object",
            });
        };
        object
            .into_iter()
            .map(|(key, value)| Ok((key, T::read(value)?)))
            .collect()
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        sink.begin_object();
        for (key, value) in self {
            sink.key(key);
            value.write(sink);
        }
        sink.end_object();
    }
}
