//! JSON text with an indentation of two spaces, the form of the state files.

use fdash_json::Json;

/// The JSON text with an indentation of two spaces, as the Node core writes its files.
pub(super) fn pretty_json(value: &Json) -> String {
    let mut text = String::new();
    write(value, 0, &mut text);
    text
}

fn write(value: &Json, depth: usize, out: &mut String) {
    match value {
        Json::List(items) if !items.is_empty() => {
            block(['[', ']'], depth, out, items, |item, out| {
                write(item, depth + 1, out);
            });
        }
        Json::Object(object) if !object.is_empty() => {
            block(['{', '}'], depth, out, object, |(key, value), out| {
                out.push_str(&Json::Text(key.clone()).to_text());
                out.push_str(": ");
                write(value, depth + 1, out);
            });
        }
        _ => out.push_str(&value.to_text()),
    }
}

fn block<T>(
    [open, close]: [char; 2],
    depth: usize,
    out: &mut String,
    items: impl IntoIterator<Item = T>,
    mut write: impl FnMut(T, &mut String),
) {
    out.push(open);
    let mut separator = "";
    for item in items {
        out.push_str(separator);
        separator = ",";
        new_line(depth + 1, out);
        write(item, out);
    }
    new_line(depth, out);
    out.push(close);
}

fn new_line(depth: usize, out: &mut String) {
    out.push('\n');
    out.extend(std::iter::repeat_n("  ", depth));
}

#[cfg(test)]
mod tests {
    use fdash_json::Json;

    use super::pretty_json;

    #[test]
    fn writes_what_json_stringify_writes_with_an_indentation() {
        let text = "{\n  \"a\": [\n    1,\n    {\n      \"b\\n\": \"\\ud800\"\n    }\n  ],\n  \
                    \"empty\": [],\n  \"none\": {},\n  \"nothing\": null\n}";
        assert_eq!(pretty_json(&Json::parse(text).unwrap()), text);
        assert_eq!(pretty_json(&Json::from(2)), "2");
    }
}
