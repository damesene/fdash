//! Counterpart of `packages/contracts/src/when/when-check.ts`: `when` clauses are evaluated by the web
//! client, the core only checks those of a manifest (ADR-0025).

mod lexer;
mod parser;

use std::fmt;

use crate::generated::WHEN_CONTEXT_KEYS;

/// What is wrong with a clause and where, counted in UTF-16 units from 0.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WhenSyntaxError {
    pub message: String,
    pub position: usize,
}

impl WhenSyntaxError {
    fn new(message: impl Into<String>, position: usize) -> Self {
        Self {
            message: message.into(),
            position,
        }
    }
}

impl fmt::Display for WhenSyntaxError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{} at position {}", self.message, self.position)
    }
}

impl std::error::Error for WhenSyntaxError {}

/// Checks the syntax of a clause and answers the keys in it that this fdash does not know, once
/// each: they are only reported, because they evaluate to `undefined`.
pub fn check_when(source: &str) -> Result<Vec<String>, WhenSyntaxError> {
    let is_known = |key: &String| WHEN_CONTEXT_KEYS.iter().any(|(known, _)| known == key);
    let mut keys = parser::keys(source)?;
    keys.retain(|key| !is_known(key));
    Ok(keys)
}

/// A syntax error for people: `when 'a &&': Unexpected end of the clause at position 4`.
pub fn format_when_error(source: &str, error: &WhenSyntaxError) -> String {
    format!("when '{source}': {error}")
}
