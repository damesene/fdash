//! Which per-user data the core stores for features, and how (ADR-0032).

use fdash_json::Json;

use crate::codec::Normalize;
use crate::generated::DEFAULT_MAX_USER_DATA_VALUE_BYTES;
use crate::schema::Schema;

/// How the values of a key are stored (ADR-0032).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UserDataShape {
    /// One value with one revision.
    Document,
    /// Items by id, each with its own revision.
    Collection,
}

/// Per-user data of a feature, as its module declares it.
#[derive(Debug)]
pub struct UserDataDefinition {
    pub key: &'static str,
    pub shape: UserDataShape,
    pub schema: &'static Schema,
    /// Checks a value and answers it with defaults filled in and without unknown fields.
    pub normalize: Normalize,
    /// The stored format's version.
    pub schema_version: u64,
    /// Collections only: most items a user keeps.
    pub max_items: Option<usize>,
    /// Largest value as JSON text, in bytes, when it is not the default.
    pub max_value_bytes: Option<u64>,
    /// JSON text of the value of a user who never stored one; documents only.
    pub empty: Option<&'static str>,
}

impl UserDataDefinition {
    /// The declaration of a key in a list of them ([`USER_DATA_DEFINITIONS`]).
    ///
    /// [`USER_DATA_DEFINITIONS`]: crate::USER_DATA_DEFINITIONS
    pub fn find(definitions: &[&'static Self], key: &str) -> Option<&'static Self> {
        definitions
            .iter()
            .copied()
            .find(|definition| definition.key == key)
    }

    /// The size limit of a value, in bytes.
    pub fn value_limit(&self) -> u64 {
        self.max_value_bytes
            .unwrap_or(DEFAULT_MAX_USER_DATA_VALUE_BYTES)
    }

    /// Checks a value: the schema, then the size. Answers the value to store or the problems as text.
    pub fn check_value(&self, value: Json, max_bytes: u64) -> Result<Json, String> {
        let value = (self.normalize)(self.schema, value).map_err(|issues| {
            let named = |path: &str| {
                if path.is_empty() {
                    "(value)".to_owned()
                } else {
                    path.to_owned()
                }
            };
            let problems = issues
                .iter()
                .map(|issue| format!("{}: {}", named(&issue.path), issue.message));
            problems.collect::<Vec<_>>().join("; ")
        })?;
        let bytes = value.to_text().len() as u64;
        if bytes > max_bytes {
            return Err(format!("the value is {bytes} bytes, more than {max_bytes}"));
        }
        Ok(value)
    }
}
