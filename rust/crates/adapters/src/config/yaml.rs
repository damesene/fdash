//! No counterpart: in TypeScript the package `yaml` makes the values. This reads the events of a YAML
//! parser with the same rules (YAML 1.2, core schema), so a file means the same as before the rewrite.

use std::collections::BTreeMap;

use fdash_json::{Json, MAX_JSON_DEPTH};
use serde_saphyr::granit_parser::{BorrowedInput, Event, Parser, ScalarStyle, Span, Tag, options};

/// More values than any configuration has; aliases of aliases reach it quickly.
const MAX_VALUES: usize = 100_000;

/// The value of a YAML text; `null` for an empty one. The error says what is wrong and where.
pub(super) fn parse_yaml(text: &str) -> Result<Json, String> {
    let options = options! { strict_indentation: true, emit_comments: false };
    let mut reader = Reader {
        parser: Parser::new_from_str_with_options(text, options),
        anchors: BTreeMap::new(),
        values: 0,
    };
    let mut document = None;
    while let Some((event, at)) = reader.next()? {
        match event {
            Event::DocumentStart { .. } if document.is_some() => {
                return Err(problem("the file must hold a single document", at));
            }
            Event::StreamStart { .. }
            | Event::StreamEnd { .. }
            | Event::DocumentStart { .. }
            | Event::DocumentEnd { .. } => {}
            event => document = Some(reader.value(event, at, 0)?),
        }
    }
    Ok(document.unwrap_or(Json::Null))
}

struct Reader<'text, I: BorrowedInput<'text>> {
    parser: Parser<'text, I>,
    /// The values with an anchor and how many values each holds.
    anchors: BTreeMap<usize, (Json, usize)>,
    /// Values made so far, with those of aliases.
    values: usize,
}

impl<'text, I: BorrowedInput<'text>> Reader<'text, I> {
    fn next(&mut self) -> Result<Option<(Event<'text>, Span)>, String> {
        let next = self.parser.next_event().transpose();
        next.map_err(|error| error.to_string())
    }

    /// The next event inside a list or an object, which always has an end.
    fn inner(&mut self) -> Result<(Event<'text>, Span), String> {
        self.next()?.ok_or_else(|| "unexpected end".to_owned())
    }

    /// The value that starts with `event`.
    fn value(&mut self, event: Event<'text>, at: Span, depth: usize) -> Result<Json, String> {
        let before = self.values;
        self.count(1, at)?;
        if depth > MAX_JSON_DEPTH {
            return Err(problem("too deeply nested", at));
        }
        let (anchor, value) = match event {
            Event::Alias { anchor_id, .. } => {
                let known = self.anchors.get(&anchor_id).cloned();
                let (value, size) =
                    known.ok_or_else(|| problem("an alias inside its own value", at))?;
                self.count(size, at)?;
                return Ok(value);
            }
            Event::Scalar {
                value,
                style,
                anchor_id,
                tag,
                ..
            } => (anchor_id, scalar(&value, style, tag.as_deref())),
            Event::SequenceStart { anchor_id, .. } => (anchor_id, self.list(depth)?),
            Event::MappingStart { anchor_id, .. } => (anchor_id, self.object(depth)?),
            _ => return Err(problem("a value is missing", at)),
        };
        if anchor != 0 {
            let size = self.values - before;
            self.anchors.insert(anchor, (value.clone(), size));
        }
        Ok(value)
    }

    fn list(&mut self, depth: usize) -> Result<Json, String> {
        let mut items = Vec::new();
        loop {
            match self.inner()? {
                (Event::SequenceEnd { .. }, _) => return Ok(Json::List(items)),
                (event, at) => items.push(self.value(event, at, depth + 1)?),
            }
        }
    }

    fn object(&mut self, depth: usize) -> Result<Json, String> {
        let mut entries: Vec<(String, Json)> = Vec::new();
        loop {
            let (event, at) = self.inner()?;
            if matches!(event, Event::MappingEnd { .. }) {
                return Ok(Json::Object(entries.into_iter().collect()));
            }
            let key = match self.value(event, at, depth + 1)? {
                Json::Null => String::new(),
                Json::Text(text) => text.to_string_lossy().into_owned(),
                Json::List(_) | Json::Object(_) => return Err(problem("a key must be a text", at)),
                other => other.to_text(),
            };
            if entries.iter().any(|(other, _)| *other == key) {
                return Err(problem("map keys must be unique", at));
            }
            let (event, at) = self.inner()?;
            entries.push((key, self.value(event, at, depth + 1)?));
        }
    }

    fn count(&mut self, values: usize, at: Span) -> Result<(), String> {
        self.values += values;
        if self.values > MAX_VALUES {
            return Err(problem("too many values", at));
        }
        Ok(())
    }
}

fn problem(what: &str, at: Span) -> String {
    let (line, column) = (at.start.line(), at.start.col() + 1);
    format!("{what} at line {line} column {column}")
}

/// Only a plain scalar without a tag for texts can be anything else than a text.
fn scalar(text: &str, style: ScalarStyle, tag: Option<&Tag>) -> Json {
    let is_core = tag.is_none_or(|tag| tag.core_suffix().is_some_and(|name| name != "str"));
    if !is_core || !matches!(style, ScalarStyle::Plain { .. }) {
        return text.into();
    }
    match text {
        "" | "~" | "null" | "Null" | "NULL" => Json::Null,
        "true" | "True" | "TRUE" => Json::Bool(true),
        "false" | "False" | "FALSE" => Json::Bool(false),
        _ => number(text).map_or_else(|| text.into(), Json::Number),
    }
}

/// The number a plain scalar is: `12`, `0o14`, `0xC`, `1.5e3` or `.inf`; `1_000` and `0b1` are texts.
fn number(text: &str) -> Option<f64> {
    let whole = |digits: &str, radix| {
        let is_plain = digits.chars().all(|digit| digit.is_digit(radix));
        let number = u64::from_str_radix(digits, radix).ok();
        number.filter(|_| is_plain).map(rounded)
    };
    if let Some(digits) = text.strip_prefix("0o") {
        return whole(digits, 8);
    }
    if let Some(digits) = text.strip_prefix("0x") {
        return whole(digits, 16);
    }
    let unsigned = text.strip_prefix(['-', '+']).unwrap_or(text);
    match (unsigned, text) {
        (".inf" | ".Inf" | ".INF", _) if text.starts_with('-') => return Some(f64::NEG_INFINITY),
        (".inf" | ".Inf" | ".INF", _) => return Some(f64::INFINITY),
        (_, ".nan" | ".NaN" | ".NAN") => return Some(f64::NAN),
        _ => {}
    }
    // What is left has the form of Rust's own numbers, which also have names (`inf`, `nan`).
    let is_number = unsigned.starts_with(|first: char| first == '.' || first.is_ascii_digit());
    text.parse().ok().filter(|_| is_number)
}

#[expect(
    clippy::cast_precision_loss,
    reason = "a number of JSON is an f64, as in JavaScript"
)]
fn rounded(number: u64) -> f64 {
    number as f64
}

#[cfg(test)]
mod tests {
    use super::parse_yaml;

    fn text(yaml: &str) -> String {
        parse_yaml(yaml).unwrap().to_text()
    }

    #[test]
    fn plain_scalars_follow_the_core_schema() {
        let numbers = "[12, -3, +4, 0o14, 0xC, 1.5e3, .5, 1., 007]";
        assert_eq!(text(numbers), "[12,-3,4,12,12,1500,0.5,1,7]");
        let texts = r#"[yes, no, 1_000, 0b1, 1:30, inf, nan, 0x, "12", '~', !!str 12, -0x1]"#;
        let expected = r#"["yes","no","1_000","0b1","1:30","inf","nan","0x","12","~","12","-0x1"]"#;
        assert_eq!(text(texts), expected);
        let others = "[~, null, true, False, NULL]";
        assert_eq!(text(others), "[null,null,true,false,null]");
    }

    #[test]
    fn a_document_is_a_value_and_an_empty_one_null() {
        let yaml = "# comment\n2: [x, {y: z}]\na:\n  b: 1 # end\n  c:\n";
        assert_eq!(text(yaml), r#"{"2":["x",{"y":"z"}],"a":{"b":1,"c":null}}"#);
        assert_eq!(text(""), "null");
        assert_eq!(text("# nothing\n"), "null");
        assert_eq!(text("---\na: 1\n...\n"), r#"{"a":1}"#);
        assert_eq!(text("a: |\n  one\n  two\n"), r#"{"a":"one\ntwo\n"}"#);
        assert_eq!(text("\u{feff}a: 1\r\n"), r#"{"a":1}"#);
    }

    #[test]
    fn aliases_repeat_a_value_and_merge_keys_are_ordinary() {
        let yaml = "base: &base {a: 1}\nother: *base\nmerged: {<<: *base}\n";
        let expected = r#"{"base":{"a":1},"other":{"a":1},"merged":{"<<":{"a":1}}}"#;
        assert_eq!(text(yaml), expected);
        assert!(parse_yaml("a: &a [*a]").is_err());
        assert!(parse_yaml("a: *unknown").is_err());
        let doubled =
            (1..30).map(|level| format!("a{level}: &a{level} [*a{0}, *a{0}]\n", level - 1));
        let bomb = format!("a0: &a0 [x]\n{}", doubled.collect::<String>());
        let refused = parse_yaml(&bomb).unwrap_err();
        assert!(refused.starts_with("too many values"), "{refused}");
    }

    #[test]
    fn errors_name_the_place() {
        let duplicate = parse_yaml("a: 1\nb: 2\na: 3\n").unwrap_err();
        assert_eq!(duplicate, "map keys must be unique at line 3 column 1");
        let second = parse_yaml("a: 1\n---\nb: 2\n").unwrap_err();
        assert!(second.contains("single"), "{second}");
        for broken in ["roots: [unclosed", "a: b: c", "\"open", "a:\n\t- b"] {
            assert!(parse_yaml(broken).is_err(), "{broken}");
        }
    }
}
