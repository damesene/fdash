//! No counterpart: what zod's schema objects hold, as static data. The tables are generated.

mod check;
mod checker;
mod message;
mod pattern;
mod text;
mod web_url;

use std::fmt;

pub(crate) use message::number_text;
pub use pattern::Pattern;
pub use web_url::WebUrl;

use crate::json::Json;

/// The rules for one JSON value. [`Schema::check`] applies them as zod does.
#[derive(Debug)]
pub enum Schema {
    Text {
        format: Option<TextFormat>,
        checks: &'static [TextCheck],
    },
    Number {
        whole: bool,
        checks: &'static [NumberCheck],
    },
    Bool,
    Null,
    /// Any value (`z.unknown()`); as a field it must be present.
    Unknown,
    /// Any JSON value (`z.json()`).
    Json,
    /// One of the values (`z.literal`, `z.enum`).
    Values(&'static [Literal]),
    List {
        item: &'static Schema,
        checks: &'static [LengthCheck],
    },
    Tuple(&'static [&'static Schema]),
    Object {
        fields: &'static [Field],
        others: OtherFields,
    },
    Record {
        key: &'static Schema,
        value: &'static Schema,
    },
    /// The first option that accepts the value counts.
    Union(&'static [&'static Schema]),
    /// The field `tag` names the option (`z.discriminatedUnion`).
    Tagged {
        tag: &'static str,
        options: &'static [TaggedOption],
    },
    Nullable(&'static Schema),
}

#[derive(Debug)]
pub struct Field {
    pub name: &'static str,
    /// False for a field with a default as well: the default is filled in when the type is read.
    pub required: bool,
    pub schema: &'static Schema,
}

/// What an object schema does with fields it does not name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OtherFields {
    Dropped,
    Refused,
}

#[derive(Debug)]
pub struct TaggedOption {
    pub values: &'static [Literal],
    pub schema: &'static Schema,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Literal {
    Text(&'static str),
    Number(f64),
    Bool(bool),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextFormat {
    Base64,
    Url,
}

#[derive(Debug)]
pub enum TextCheck {
    Length(LengthCheck),
    Pattern {
        pattern: &'static Pattern,
        message: Option<&'static str>,
    },
}

#[derive(Debug, Clone, Copy)]
pub struct LengthCheck {
    pub bound: Bound,
    pub limit: usize,
    /// Replaces zod's message.
    pub message: Option<&'static str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Bound {
    Min,
    Max,
}

#[derive(Debug, Clone, Copy)]
pub struct NumberCheck {
    pub bound: Bound,
    pub limit: f64,
    /// Whether the limit itself is allowed.
    pub inclusive: bool,
}

/// One reason why a value does not fit its schema, as zod reports it. The texts are for people: a lone
/// surrogate in a key is U+FFFD here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Issue {
    /// The keys and indices to the value, joined with dots; empty for the value itself.
    pub path: String,
    pub message: String,
}

impl fmt::Display for Issue {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}: {}", self.path, self.message)
    }
}

impl Schema {
    /// Every issue of `value`, in zod's order; `None` stands for a missing value (`undefined`).
    pub fn check(&'static self, value: Option<&Json>) -> Vec<Issue> {
        check::issues(self, value)
    }

    pub fn accepts(&'static self, value: &Json) -> bool {
        self.check(Some(value)).is_empty()
    }
}
