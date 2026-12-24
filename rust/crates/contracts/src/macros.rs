//! No counterpart: how the generated types are read and written (`codec.rs`).

/// Reads one field; the first word says when it is there.
macro_rules! read_field {
    ($fields:ident, required $name:literal) => {
        $fields.required($name)?
    };
    ($fields:ident, optional $name:literal) => {
        $fields.optional($name)?
    };
    ($fields:ident, or_default $name:literal $default:literal) => {
        $fields.or_default($name, $default)?
    };
    ($fields:ident, flag $name:literal $only:expr) => {
        $fields.take($name).is_some()
    };
}

/// Writes one field: the counterpart of `read_field`.
macro_rules! write_field {
    ($sink:ident, required $name:literal, $value:expr) => {
        $sink.str_key($name);
        $crate::codec::Wire::write(&$value, $sink);
    };
    ($sink:ident, optional $name:literal, $value:expr) => {
        if let Some(value) = &$value {
            write_field!($sink, required $name, *value);
        }
    };
    ($sink:ident, or_default $name:literal $default:literal, $value:expr) => {
        write_field!($sink, required $name, $value);
    };
    ($sink:ident, flag $name:literal $only:expr, $value:expr) => {
        if $value {
            write_field!($sink, constant $name, $only);
        }
    };
    ($sink:ident, constant $name:literal, $value:expr) => {
        $sink.str_key($name);
        $value.write($sink);
    };
}

/// An object with at least one field: `[constants]`, then for each field how it is read and written
/// (`read_field`), its name in Rust and on the wire. A `flag` is a field with one possible value.
macro_rules! wire_object {
    ($type:ident = $schema:ident, [$($constant:literal = $value:expr),*], {
        $($kind:ident $field:ident $name:literal $(($extra:tt $($more:tt)*))?),* $(,)?
    }) => {
        impl $crate::codec::Contract for $type {
            const SCHEMA: &'static $crate::schema::Schema = &$schema;
        }

        impl $crate::codec::Wire for $type {
            fn read(json: $crate::json::Json) -> Result<Self, $crate::codec::ReadError> {
                let mut fields = $crate::codec::Fields::of(json)?;
                Ok(Self { $($field: read_field!(fields, $kind $name $($extra $($more)*)?)),* })
            }

            fn write<S: $crate::json::JsonSink>(&self, sink: &mut S) {
                sink.begin_object();
                $(write_field!(sink, constant $constant, $value);)*
                $(write_field!(sink, $kind $name $($extra $($more)*)?, self.$field);)*
                sink.end_object();
            }
        }
    };
}

/// An object without fields of its own: only constants, or nothing.
macro_rules! wire_empty {
    ($type:ident = $schema:ident, [$($constant:literal = $value:expr),*]) => {
        impl $crate::codec::Contract for $type {
            const SCHEMA: &'static $crate::schema::Schema = &$schema;
        }

        impl $crate::codec::Wire for $type {
            fn read(json: $crate::json::Json) -> Result<Self, $crate::codec::ReadError> {
                $crate::codec::Fields::of(json).map(|_| Self {})
            }

            fn write<S: $crate::json::JsonSink>(&self, sink: &mut S) {
                sink.begin_object();
                $(write_field!(sink, constant $constant, $value);)*
                sink.end_object();
            }
        }
    };
}

/// An enum of fixed texts.
macro_rules! text_enum {
    ($(#[$doc:meta])* $type:ident { $($variant:ident = $text:literal),* $(,)? }) => {
        $(#[$doc])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        pub enum $type { $($variant),* }

        impl $type {
            pub const ALL: &'static [Self] = &[$(Self::$variant),*];

            pub const fn as_str(self) -> &'static str {
                match self { $(Self::$variant => $text),* }
            }

            /// The value with this text.
            pub fn from_text(text: &str) -> Option<Self> {
                match text {
                    $($text => Some(Self::$variant),)*
                    _ => None,
                }
            }
        }
    };
}

/// One of several fixed texts on the wire.
macro_rules! wire_values {
    ($(#[$doc:meta])* $type:ident = $schema:ident { $($variant:ident = $text:literal),* $(,)? }) => {
        text_enum!($(#[$doc])* $type { $($variant = $text),* });

        impl $crate::codec::Contract for $type {
            const SCHEMA: &'static $crate::schema::Schema = &$schema;
        }

        impl $crate::codec::Wire for $type {
            fn read(json: $crate::json::Json) -> Result<Self, $crate::codec::ReadError> {
                json.as_text()
                    .and_then(|text| text.as_str())
                    .and_then(Self::from_text)
                    .ok_or($crate::codec::ReadError { expected: stringify!($type) })
            }

            fn write<S: $crate::json::JsonSink>(&self, sink: &mut S) {
                sink.str(self.as_str());
            }
        }
    };
}

/// The first variant whose schema accepts the value; the variants are in the schema's order.
macro_rules! wire_union {
    ($type:ident = $schema:ident, [$($variant:ident),*]) => {
        impl $crate::codec::Contract for $type {
            const SCHEMA: &'static $crate::schema::Schema = &$schema;
        }

        impl $crate::codec::Wire for $type {
            fn read(json: $crate::json::Json) -> Result<Self, $crate::codec::ReadError> {
                let mut options = Self::options();
                $(
                    if options.next().is_some_and(|option| option.accepts(&json)) {
                        return $crate::codec::Wire::read(json).map(Self::$variant);
                    }
                )*
                Err($crate::codec::ReadError { expected: stringify!($type) })
            }

            fn write<S: $crate::json::JsonSink>(&self, sink: &mut S) {
                match self { $(Self::$variant(value) => value.write(sink)),* }
            }
        }

        impl $type {
            fn options() -> impl Iterator<Item = &'static $crate::schema::Schema> {
                let options: &[&$crate::schema::Schema] = match &$schema {
                    $crate::schema::Schema::Union(options) => options,
                    _ => &[],
                };
                options.iter().copied()
            }
        }
    };
}

/// An object whose field `$tag` names the variant: `[variants without fields: their type]`, then
/// `[variants with fields: the tag's values]`.
macro_rules! wire_tagged {
    ($type:ident = $schema:ident, $tag:literal, [$($unit:ident: $empty:ident),*], [
        $($variant:ident: [$($value:expr),+]),*
    ]) => {
        impl $crate::codec::Contract for $type {
            const SCHEMA: &'static $crate::schema::Schema = &$schema;
        }

        impl $crate::codec::Wire for $type {
            fn read(json: $crate::json::Json) -> Result<Self, $crate::codec::ReadError> {
                $(
                    if <$empty as $crate::codec::Contract>::SCHEMA.accepts(&json) {
                        return Ok(Self::$unit);
                    }
                )*
                $(
                    if $crate::codec::has_tag(&json, $tag, &[$($value),+]) {
                        return $crate::codec::Wire::read(json).map(Self::$variant);
                    }
                )*
                Err($crate::codec::ReadError { expected: stringify!($type) })
            }

            fn write<S: $crate::json::JsonSink>(&self, sink: &mut S) {
                match self {
                    $(Self::$unit => $empty {}.write(sink),)*
                    $(Self::$variant(value) => value.write(sink),)*
                }
            }
        }
    };
}
