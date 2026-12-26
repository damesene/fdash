//! Reads TOML into JSON values and says what is wrong in the words and places of the file.

use std::ops::Range;

use fdash_json::{Json, JsonObject, from_integer};
use toml::Spanned;
use toml::de::{DeInteger, DeTable, DeValue};

/// How a Windows path is written, for whoever used double quotes.
pub(super) const SINGLE_QUOTES: &str = "in double quotes a backslash starts an escape such as \\t; write a \
     Windows path in single quotes, for example 'C:\\Data'";

/// The table of a TOML text. The error goes on after the name of the file: `is not valid TOML: ...`.
pub(super) fn parse_toml(bytes: &[u8]) -> Result<JsonObject, String> {
    let text = std::str::from_utf8(bytes).map_err(|error| {
        let valid = bytes.get(..error.valid_up_to()).unwrap_or_default();
        let place = place(&String::from_utf8_lossy(valid), error.valid_up_to());
        format!("is not UTF-8 text {place}: save it as UTF-8")
    })?;
    let table = DeTable::parse(text).map_err(|error| {
        let at = error.span().unwrap_or(text.len()..text.len());
        let hint = if has_escape(text, &at) {
            format!(" ({SINGLE_QUOTES})")
        } else {
            String::new()
        };
        let place = place(text, at.start);
        format!("is not valid TOML: {} {place}{hint}", error.message())
    })?;
    let reader = Reader { text };
    reader.table(table.get_ref(), "")
}

struct Reader<'text> {
    text: &'text str,
}

impl Reader<'_> {
    fn table(&self, table: &DeTable<'_>, path: &str) -> Result<JsonObject, String> {
        let entries = table.iter().map(|(key, value)| {
            let key = key.get_ref();
            let path = joined(path, key);
            Ok::<_, String>((key.to_string(), self.value(value, &path)?))
        });
        entries.collect()
    }

    /// `path` is the key as the messages of the schema name it: `roots.0.path`.
    fn value(&self, value: &Spanned<DeValue<'_>>, path: &str) -> Result<Json, String> {
        let refused = |what: &str| {
            let place = place(self.text, value.span().start);
            format!("has a value fdash cannot use: {path} {place} is {what}")
        };
        match value.get_ref() {
            DeValue::String(text) => Ok(text.as_ref().into()),
            DeValue::Boolean(value) => Ok(Json::Bool(*value)),
            DeValue::Integer(number) => {
                whole(number).ok_or_else(|| refused("a number that is too large"))
            }
            DeValue::Float(_) => Err(refused("a decimal number; numbers are whole here")),
            DeValue::Datetime(_) => Err(refused("a date or time; a text needs quotes")),
            DeValue::Array(items) => {
                let items = items.iter().enumerate();
                let items =
                    items.map(|(at, item)| self.value(item, &joined(path, &at.to_string())));
                items.collect::<Result<_, _>>().map(Json::List)
            }
            DeValue::Table(table) => self.table(table, path).map(Json::Object),
        }
    }
}

fn joined(path: &str, key: &str) -> String {
    if path.is_empty() {
        key.to_owned()
    } else {
        format!("{path}.{key}")
    }
}

fn whole(number: &DeInteger<'_>) -> Option<Json> {
    let number = i64::from_str_radix(number.as_str(), number.radix()).ok()?;
    Some(Json::Number(from_integer(number)))
}

/// Whether the line of a mistake has a backslash after a double quote.
fn has_escape(text: &str, at: &Range<usize>) -> bool {
    let start = text.get(..at.start).and_then(|before| before.rfind('\n'));
    let line = text.get(start.map_or(0, |end| end + 1)..);
    let line = line.and_then(|rest| rest.lines().next()).unwrap_or("");
    line.split_once('"')
        .is_some_and(|(_, quoted)| quoted.contains('\\'))
}

/// Line and column of a byte, as an editor counts them.
fn place(text: &str, at: usize) -> String {
    let before = text.get(..at).unwrap_or(text);
    let line = before.matches('\n').count() + 1;
    let column = before
        .chars()
        .rev()
        .take_while(|&part| part != '\n')
        .count()
        + 1;
    format!("at line {line} column {column}")
}

#[cfg(test)]
mod tests {
    use fdash_json::Json;

    use super::parse_toml;

    fn text(toml: &str) -> String {
        Json::Object(parse_toml(toml.as_bytes()).unwrap()).to_text()
    }

    fn problem(toml: &str) -> String {
        parse_toml(toml.as_bytes()).unwrap_err()
    }

    #[test]
    fn tables_lists_and_plain_values_become_json() {
        let toml = "a = 1 # end\nb.c = 'x'\n[[roots]]\npath = 'C:\\Data'\n[[roots]]\nok = true\n";
        let expected = r#"{"a":1,"b":{"c":"x"},"roots":[{"path":"C:\\Data"},{"ok":true}]}"#;
        assert_eq!(text(toml), expected);
        let numbers = "a = [+4, -3, 0xC, 0o14, 0b11, 1_000]";
        assert_eq!(text(numbers), r#"{"a":[4,-3,12,12,3,1000]}"#);
        assert_eq!(text(""), "{}");
        assert_eq!(text("\u{feff}a = 1\r\n"), r#"{"a":1}"#);
    }

    #[test]
    fn values_of_other_types_are_refused_with_their_key_and_place() {
        let refused = [
            (
                "[jobs]\nretentionDays = 1.5",
                "jobs.retentionDays at line 2 column 17 is a decimal number",
            ),
            ("a = inf", "a at line 1 column 5 is a decimal number"),
            (
                "[[roots]]\nlabel = 2026-12-26",
                "roots.0.label at line 2 column 9 is a date",
            ),
            (
                "a = 9223372036854775808",
                "a at line 1 column 5 is a number that is too large",
            ),
        ];
        for (toml, expected) in refused {
            let problem = problem(toml);
            assert!(problem.contains(expected), "{problem}");
        }
    }

    #[test]
    fn mistakes_name_the_place() {
        for (toml, place) in [
            ("a = 1\nb = 2\na = 3\n", "line 3 column 1"),
            ("roots = [unclosed", "line 1"),
            ("server:\n  port: 80\n", "line 1"),
            ("á = 1\n", "line 1 column 1"),
            ("[[roots]]\npath = /data\n", "line 2 column 8"),
        ] {
            let problem = problem(toml);
            assert!(problem.starts_with("is not valid TOML: "), "{problem}");
            assert!(problem.contains(place), "{problem}");
            assert!(!problem.contains("single quotes"), "{problem}");
        }
        let encoded = parse_toml(b"a = 1\nb = '\xe1'\n").unwrap_err();
        assert!(
            encoded.starts_with("is not UTF-8 text at line 2 column 6"),
            "{encoded}"
        );
    }

    #[test]
    fn a_windows_path_in_double_quotes_is_told_about_single_quotes() {
        for path in [r"C:\Data", r"C:\Users\ann", r"C:\x", r"D:\", r"\\nas\share"] {
            let problem = problem(&format!("[[roots]]\nid = \"a\"\npath = \"{path}\"\n"));
            assert!(problem.contains("at line 3 column"), "{problem}");
            assert!(
                problem.contains(r"in single quotes, for example 'C:\Data'"),
                "{problem}"
            );
        }
    }
}
