//! What a cell shows and what an edited one takes: the type of the value says both.
use serde_json::{Map, Value, json};

use crate::{Error, Result};

/// `&track.artist`, `format!(..)`, `track.year` and `Cell::new(..)` alike.
pub trait Shown {
    /// What the handler of an edited cell gets.
    type Typed;
    fn cell(self) -> Cell;
    fn read(typed: &str) -> Result<Self::Typed>;
    /// What the column says of itself: `kind`, `min`, `required`.
    fn kind() -> Map<String, Value> {
        Map::new()
    }
}

/// A cell with more to say than a text.
pub struct Cell {
    pub(crate) text: String,
    pub(crate) error: Option<String>,
    is_plain: bool,
}

impl Cell {
    pub fn new(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            error: None,
            is_plain: false,
        }
    }

    pub fn error(self, error: Option<&str>) -> Self {
        Self {
            error: error.map(str::to_owned),
            ..self
        }
    }

    /// A number that is counted, not stored: any size, at the right.
    pub fn number(number: usize) -> Count {
        Count(number)
    }

    fn plain(text: String) -> Self {
        Self {
            is_plain: true,
            ..Self::new(text)
        }
    }

    /// `refused`: why the last edit of the cell did not count.
    pub(crate) fn describe(self, refused: Option<String>) -> Value {
        match (refused, self.error) {
            (Some(error), _) => json!({ "text": self.text, "error": error, "refused": true }),
            (None, Some(error)) => json!({ "text": self.text, "error": error }),
            (None, None) if self.is_plain => json!(self.text),
            (None, None) => json!({ "text": self.text }),
        }
    }
}

macro_rules! shown_as_text {
    ($($text:ty),*) => {$(
        impl Shown for $text {
            type Typed = String;
            fn cell(self) -> Cell {
                Cell::plain(self.to_string())
            }
            fn read(typed: &str) -> Result<String> {
                Ok(typed.to_owned())
            }
        }
    )*};
}
shown_as_text!(String, &String, &str);

impl Shown for Cell {
    type Typed = String;
    fn cell(self) -> Cell {
        self
    }
    fn read(typed: &str) -> Result<String> {
        Ok(typed.to_owned())
    }
}

/// A number has to be there: an emptied cell is refused.
impl Shown for u32 {
    type Typed = u32;
    fn cell(self) -> Cell {
        Cell::plain(self.to_string())
    }
    fn read(typed: &str) -> Result<u32> {
        <Option<u32>>::read(typed)?.ok_or_else(|| Error("A number is needed".to_owned()))
    }
    fn kind() -> Map<String, Value> {
        let mut kind = <Option<u32>>::kind();
        kind.insert("required".to_owned(), json!(true));
        kind
    }
}

impl Shown for Option<u32> {
    type Typed = Option<u32>;
    fn cell(self) -> Cell {
        Cell::plain(self.map(|number| number.to_string()).unwrap_or_default())
    }
    fn read(typed: &str) -> Result<Option<u32>> {
        let typed = typed.trim();
        if typed.is_empty() {
            return Ok(None);
        }
        if typed.starts_with('-') {
            return Err(Error("At least 0".to_owned()));
        }
        let number = typed.parse();
        number
            .map(Some)
            .map_err(|_| Error("Not a number".to_owned()))
    }
    fn kind() -> Map<String, Value> {
        Map::from_iter([
            ("kind".to_owned(), json!("number")),
            ("min".to_owned(), json!(0)),
        ])
    }
}

pub struct Count(usize);

impl Shown for Count {
    type Typed = Option<u32>;
    fn cell(self) -> Cell {
        Cell::plain(self.0.to_string())
    }
    fn read(typed: &str) -> Result<Option<u32>> {
        <Option<u32>>::read(typed)
    }
    fn kind() -> Map<String, Value> {
        Map::from_iter([("kind".to_owned(), json!("number"))])
    }
}
