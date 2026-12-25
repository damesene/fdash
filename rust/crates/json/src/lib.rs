//! JSON as JavaScript knows it, which is what the web client sends and expects: text that may hold a lone
//! surrogate ([`WireText`]), JSON values ([`Json`]) with their reader and writer, and numbers written as
//! JavaScript writes them. A leaf crate, so that the domain and the contracts share one model.

mod number;
mod object;
mod parse;
mod text;
mod value;
mod write;

pub use number::{MAX_SAFE_INTEGER, from_integer, number_text, to_integer};
pub use object::{JsonObject, Record};
pub use parse::{JsonError, MAX_JSON_DEPTH};
pub use text::{Units, WireText, is_space};
pub use value::Json;
pub use write::{JsonSink, TextSink, ValueSink};
