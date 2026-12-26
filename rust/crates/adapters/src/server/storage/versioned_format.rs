//! A stored JSON format with its version and migrations (ADR-0018).

use std::fmt;

use fdash_contracts::{Issue, Schema, Wire};
use fdash_json::{Json, JsonObject, to_integer};

use super::whole_number;

/// A stored JSON format with a `schemaVersion` (D1, ADR-0018): the JSON state files and the JSON
/// columns in SQLite all go through one of these.
///
/// - Encoding writes the current version.
/// - Decoding reads any known version: older documents run through the migrations one version at a
///   time, then the current schema checks the result. A missing `schemaVersion` is version 0 (data
///   written before versioning).
/// - A newer version than this build knows, an unknown version or invalid data is an error that names
///   the format, so that startup can stop with a clear message or, for an interrupted job, mark it not
///   resumable with that explanation.
pub struct VersionedFormat {
    pub name: &'static str,
    /// Checks the current version, without the field `schemaVersion`.
    pub schema: &'static Schema,
    pub current_version: u64,
    pub migrations: &'static [Migration],
}

/// Not the schema: nobody prints it, and every crate with a stored format would get the code for it.
impl fmt::Debug for VersionedFormat {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("VersionedFormat");
        fields.field("name", &self.name);
        fields.finish_non_exhaustive()
    }
}

/// Turns a document of version `from` (without `schemaVersion`) into the next version.
#[derive(Debug)]
pub struct Migration {
    pub from: u64,
    pub migrate: fn(JsonObject) -> JsonObject,
}

const VERSION: &str = "schemaVersion";

impl VersionedFormat {
    pub(in crate::server) fn encode(&self, value: &impl Wire) -> Json {
        let version = (VERSION.into(), whole_number(self.current_version));
        let Json::Object(document) = value.to_json() else {
            return Json::Null;
        };
        Json::Object([version].into_iter().chain(document).collect())
    }

    /// [`VersionedFormat::encode`] as text.
    pub(in crate::server) fn encode_text(&self, value: &impl Wire) -> String {
        let document = value.to_json_text();
        let fields = document.strip_prefix('{').unwrap_or(&document);
        let comma = if fields == "}" { "" } else { "," };
        let version = self.current_version;
        format!("{{\"{VERSION}\":{version}{comma}{fields}")
    }

    /// The stored value, or why it cannot be read.
    pub(in crate::server) fn decode<T: Wire>(&self, raw: Json) -> Result<T, String> {
        let document = self.current_document(raw)?;
        T::read(document).map_err(|error| self.failure(&format!("invalid data ({error})")))
    }

    /// [`VersionedFormat::decode`] of a text.
    pub(in crate::server) fn decode_text<T: Wire>(&self, text: &str) -> Result<T, String> {
        let raw = Json::parse(text).map_err(|_| self.failure("the stored JSON is unreadable"))?;
        self.decode(raw)
    }

    /// The document in the current version, checked.
    fn current_document(&self, raw: Json) -> Result<Json, String> {
        let Json::Object(raw) = raw else {
            return Err(self.failure("expected a JSON object"));
        };
        let stored = self.stored_version(&raw)?;
        let mut document: JsonObject = raw.into_iter().filter(|(key, _)| *key != VERSION).collect();
        for version in stored..self.current_version {
            let migration = self.migrations.iter().find(|next| next.from == version);
            let migration = migration.ok_or_else(|| {
                self.failure(&format!("no migration from schemaVersion {version}"))
            })?;
            document = (migration.migrate)(document);
        }
        let document = Json::Object(document);
        let issues = self.schema.check(Some(&document));
        if issues.is_empty() {
            return Ok(document);
        }
        let problems = issue_texts(&issues, "");
        Err(self.failure(&format!("invalid data ({problems})")))
    }

    fn stored_version(&self, raw: &JsonObject) -> Result<u64, String> {
        let Some(version) = raw.get(VERSION) else {
            return Ok(0);
        };
        let whole = version.as_number().and_then(to_integer);
        let whole = whole.and_then(|number| u64::try_from(number).ok());
        let stored = whole
            .ok_or_else(|| self.failure(&format!("invalid schemaVersion {}", version.to_text())))?;
        if stored > self.current_version {
            return Err(self.failure(&newer_version(stored, self.current_version)));
        }
        Ok(stored)
    }

    fn failure(&self, problem: &str) -> String {
        format!("{}: {problem}", self.name)
    }
}

pub(super) fn newer_version(stored: u64, current: u64) -> String {
    format!("schemaVersion {stored} is newer than this fdash build reads ({current})")
}

/// The issues as one text; `prefix` is the path of the checked value.
pub(super) fn issue_texts(issues: &[Issue], prefix: &str) -> String {
    let texts = issues.iter().map(|issue| {
        let path = match (prefix, issue.path.as_str()) {
            ("", "") => "(root)".to_owned(),
            (prefix, "") => prefix.to_owned(),
            ("", path) => path.to_owned(),
            (prefix, path) => format!("{prefix}.{path}"),
        };
        format!("{path}: {}", issue.message)
    });
    texts.collect::<Vec<_>>().join("; ")
}

#[cfg(test)]
mod tests {
    use fdash_contracts::{Contract, Schema};
    use fdash_json::{Json, JsonObject};

    use super::super::stored::{TEXT, WHOLE};
    use super::{Migration, VersionedFormat};

    stored_object! {
        struct Look {
            required theme "theme": String = &TEXT,
            required font_size "fontSize": u64 = &WHOLE,
        }
    }

    static FORMAT: VersionedFormat = VersionedFormat {
        name: "settings",
        schema: Look::SCHEMA,
        current_version: 2,
        migrations: &[
            // Without a version: { dark: boolean }
            Migration {
                from: 0,
                migrate: |document| {
                    let dark = document.get("dark") == Some(&Json::Bool(true));
                    let theme = if dark { "dark" } else { "light" };
                    [("theme", theme.into())].into_iter().collect()
                },
            },
            Migration {
                from: 1,
                migrate: |document| {
                    let size = [("fontSize".into(), 14.into())];
                    document.into_iter().chain(size).collect::<JsonObject>()
                },
            },
        ],
    };

    fn decode(text: &str) -> Result<Look, String> {
        FORMAT.decode_text(text)
    }

    fn look(theme: &str, font_size: u64) -> Look {
        let theme = theme.to_owned();
        Look { theme, font_size }
    }

    #[test]
    fn writes_the_current_version_and_reads_it_back() {
        let text = r#"{"schemaVersion":2,"theme":"dark","fontSize":12}"#;
        assert_eq!(FORMAT.encode_text(&look("dark", 12)), text);
        assert_eq!(FORMAT.encode(&look("dark", 12)).to_text(), text);
        assert_eq!(decode(text), Ok(look("dark", 12)));
    }

    #[test]
    fn migrates_older_versions_step_by_step() {
        assert_eq!(decode(r#"{"dark":true}"#), Ok(look("dark", 14)));
        let first = decode(r#"{"schemaVersion":1,"theme":"light"}"#);
        assert_eq!(first, Ok(look("light", 14)));
    }

    #[test]
    fn names_the_format_and_the_problem_when_data_cannot_be_read() {
        let newer = decode(r#"{"schemaVersion":3,"theme":"dark","fontSize":1}"#).unwrap_err();
        let expected = "settings: schemaVersion 3 is newer than this fdash build reads (2)";
        assert_eq!(newer, expected);
        let broken = decode(r#"{"schemaVersion":2,"theme":1,"fontSize":1}"#).unwrap_err();
        assert!(
            broken.starts_with("settings: invalid data (theme: "),
            "{broken}"
        );
        assert!(decode("[]").is_err());
        assert!(decode(r#"{"schemaVersion":"2"}"#).is_err());
        assert!(decode(r#"{"schemaVersion":-1}"#).is_err());
        let broken = "settings: the stored JSON is unreadable";
        assert_eq!(decode("{"), Err(broken.to_owned()));
    }

    #[test]
    fn a_schema_is_an_object() {
        assert!(matches!(Look::SCHEMA, Schema::Object { .. }));
    }
}
