//! What the stored formats are written with: `stored_object!` gives both the check and the type. The shapes
//! belong to the storage, not to the wire, so either can change without the other.

use fdash_contracts::{
    Bound, Field, JsonSink, LengthCheck, NumberCheck, OtherFields, ReadError, Schema, TextCheck,
    Wire,
};
use fdash_json::{Json, JsonObject, WireText};

/// `z.string()`.
pub(in crate::server) static TEXT: Schema = Schema::Text {
    format: None,
    checks: &[],
};

/// Values of settings by field: any JSON.
pub(in crate::server) static STORED_VALUES: Schema = Schema::Record {
    key: &TEXT,
    value: &Schema::Json,
};

/// `z.string().min(1)`.
pub(in crate::server) static NOT_EMPTY: Schema = Schema::Text {
    format: None,
    checks: &[TextCheck::Length(LengthCheck {
        bound: Bound::Min,
        limit: 1,
        message: None,
    })],
};

/// `z.int().nonnegative()`.
pub(in crate::server) static WHOLE: Schema = Schema::Number {
    whole: true,
    checks: &[from_zero(true)],
};

/// `z.int().positive()`.
pub(in crate::server) static POSITIVE: Schema = Schema::Number {
    whole: true,
    checks: &[from_zero(false)],
};

pub(in crate::server) const fn from_zero(inclusive: bool) -> NumberCheck {
    NumberCheck {
        bound: Bound::Min,
        limit: 0.0,
        inclusive,
    }
}

/// `z.array(item)`.
pub(in crate::server) const fn list(item: &'static Schema) -> Schema {
    Schema::List { item, checks: &[] }
}

/// `z.object`, for a value that a type of the contracts reads and writes.
pub(in crate::server) const fn object(fields: &'static [Field]) -> Schema {
    Schema::Object {
        fields,
        others: OtherFields::Dropped,
    }
}

pub(in crate::server) const fn required(name: &'static str, schema: &'static Schema) -> Field {
    Field {
        name,
        required: true,
        schema,
    }
}

pub(in crate::server) const fn optional(name: &'static str, schema: &'static Schema) -> Field {
    Field {
        name,
        required: false,
        schema,
    }
}

/// An object of a stored format: for each field whether it is `required` or `optional`, its names in
/// Rust and in the JSON, its type and its schema. Unknown fields are left out when it is read. Constants
/// in brackets (`["kind" = "transfer"]`) are written first.
macro_rules! stored_object {
    ($(#[$meta:meta])* $vis:vis struct $type:ident $([$($constant:literal = $text:literal),+])? {
        $($kind:ident $field:ident $name:literal: $value:ty = $schema:expr),+ $(,)?
    }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, PartialEq)]
        $vis struct $type {
            $($vis $field: stored_object!(@type $kind $value)),+
        }

        impl fdash_contracts::Contract for $type {
            const SCHEMA: &'static fdash_contracts::Schema = {
                static SCHEMA: fdash_contracts::Schema = fdash_contracts::Schema::Object {
                    fields: &[$(fdash_contracts::Field {
                        name: $name,
                        required: stored_object!(@required $kind),
                        schema: $schema,
                    }),+],
                    others: fdash_contracts::OtherFields::Dropped,
                };
                &SCHEMA
            };
        }

        impl fdash_contracts::Wire for $type {
            fn read(json: fdash_json::Json) -> Result<Self, fdash_contracts::ReadError> {
                let mut fields = $crate::server::storage::stored::StoredFields::of(json)?;
                Ok(Self { $($field: fields.$kind($name)?),+ })
            }

            fn write<S: fdash_json::JsonSink>(&self, sink: &mut S) {
                sink.begin_object();
                $($(sink.str_key($constant); sink.str($text);)+)?
                $(stored_object!(@write $kind sink, $name, &self.$field);)+
                sink.end_object();
            }
        }
    };
    (@type required $value:ty) => { $value };
    (@type optional $value:ty) => { Option<$value> };
    (@required required) => { true };
    (@required optional) => { false };
    (@write required $sink:ident, $name:literal, $value:expr) => {
        $sink.str_key($name);
        fdash_contracts::Wire::write($value, $sink);
    };
    (@write optional $sink:ident, $name:literal, $value:expr) => {
        if let Some(value) = $value {
            stored_object!(@write required $sink, $name, value);
        }
    };
}

/// The fields of an object while a stored value is made of them.
pub(in crate::server) struct StoredFields(Vec<(WireText, Json)>);

impl StoredFields {
    pub(in crate::server) fn of(json: Json) -> Result<Self, ReadError> {
        let Json::Object(object) = json else {
            return Err(ReadError {
                expected: "an object",
            });
        };
        Ok(Self(object.into_iter().collect()))
    }

    pub(in crate::server) fn required<T: Wire>(
        &mut self,
        name: &'static str,
    ) -> Result<T, ReadError> {
        self.optional(name)?.ok_or(ReadError { expected: name })
    }

    pub(in crate::server) fn optional<T: Wire>(
        &mut self,
        name: &'static str,
    ) -> Result<Option<T>, ReadError> {
        let place = self.0.iter().position(|(key, _)| *key == name);
        let value = place.map(|place| self.0.swap_remove(place).1);
        value.map(T::read).transpose()
    }
}

/// A domain enum that is stored as its text.
pub(in crate::server) trait StoredName: Copy {
    /// Its texts, in the order of the domain.
    const SCHEMA: &'static Schema;

    fn text(self) -> &'static str;

    fn of(text: &str) -> Option<Self>;
}

/// The value of a [`StoredName`] as a field.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(in crate::server) struct Named<T>(pub(in crate::server) T);

impl<T: StoredName> Wire for Named<T> {
    fn read(json: Json) -> Result<Self, ReadError> {
        let named = json.as_text().and_then(WireText::as_str).and_then(T::of);
        named.map(Self).ok_or(ReadError {
            expected: "a known name",
        })
    }

    fn write<S: JsonSink>(&self, sink: &mut S) {
        sink.str(self.0.text());
    }
}

/// Makes enums of `text_enum!` [`StoredName`]s.
macro_rules! stored_names {
    ($($type:ty),+ $(,)?) => {
        $(impl $crate::server::storage::stored::StoredName for $type {
            const SCHEMA: &'static fdash_contracts::Schema = {
                static NAMES: [fdash_contracts::Literal; <$type>::ALL.len()] = {
                    let mut names = [fdash_contracts::Literal::Text(""); <$type>::ALL.len()];
                    let mut free: &mut [fdash_contracts::Literal] = &mut names;
                    let mut values: &[$type] = &<$type>::ALL;
                    while let ([name, others @ ..], [value, rest @ ..]) = (free, values) {
                        *name = fdash_contracts::Literal::Text(value.as_str());
                        free = others;
                        values = rest;
                    }
                    names
                };
                static SCHEMA: fdash_contracts::Schema = fdash_contracts::Schema::Values(&NAMES);
                &SCHEMA
            };

            fn text(self) -> &'static str {
                self.as_str()
            }

            fn of(text: &str) -> Option<Self> {
                Self::from_text(text)
            }
        })+
    };
}

/// `document` with one field more.
pub(in crate::server) fn with_field(document: JsonObject, name: &str, value: Json) -> JsonObject {
    document.into_iter().chain([(name.into(), value)]).collect()
}
