//! Counterpart of `packages/adapters-node/src/plugins/svg-icon.ts`.

use fdash_json::is_space;

/// Largest icon file accepted, in bytes.
pub(super) const MAX_SVG_ICON_BYTES: usize = 8 * 1024;

const ELEMENTS: &[&str] = &[
    "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon",
];

const ATTRIBUTES: &[&str] = &[
    "xmlns",
    "aria-hidden",
    "viewBox",
    "width",
    "height",
    "d",
    "cx",
    "cy",
    "r",
    "rx",
    "ry",
    "x",
    "y",
    "x1",
    "y1",
    "x2",
    "y2",
    "points",
    "fill",
    "fill-rule",
    "fill-opacity",
    "clip-rule",
    "stroke",
    "stroke-width",
    "stroke-linecap",
    "stroke-linejoin",
    "stroke-miterlimit",
    "stroke-opacity",
    "opacity",
    "transform",
];

const SVG_NAMESPACE: &str = "http://www.w3.org/2000/svg";

const NOT_AN_ELEMENT: &str =
    "contains markup that is not a plain element (DOCTYPE, CDATA, instructions)";

/// Checks the bytes of an icon file and answers its markup rebuilt from the allowed parts, or what is
/// wrong with it (`is not UTF-8 text`).
///
/// A plugin's command icon (ADR-0026) is accepted only as a small, static drawing. It is checked at the
/// boundary by an allow-list and written out again from what was read, so nothing outside the list
/// reaches a client: shapes and their presentation attributes only; no scripts, styles, links, images,
/// text, entities, comments with content of their own, event attributes or `url(...)` references. The
/// web UI draws it as a CSS mask, never as markup.
pub(super) fn sanitize_svg_icon(bytes: &[u8]) -> Result<String, String> {
    if bytes.len() > MAX_SVG_ICON_BYTES {
        return Err(format!("is larger than {MAX_SVG_ICON_BYTES} bytes"));
    }
    let text = std::str::from_utf8(bytes).map_err(|_| "is not UTF-8 text")?;
    let text = text.trim_matches(is_space);
    rebuild(after_xml_declaration(text).unwrap_or(text))
}

fn after_xml_declaration(text: &str) -> Option<&str> {
    let declaration = text.strip_prefix("<?xml")?;
    let (inside, rest) = declaration.split_once('?')?;
    inside.starts_with(is_space).then_some(())?;
    rest.strip_prefix('>')
}

fn after_comment(text: &str) -> Option<&str> {
    let (_, rest) = text.strip_prefix("<!--")?.split_once("-->")?;
    Some(rest)
}

fn rebuild(source: &str) -> Result<String, String> {
    let mut open: Vec<&str> = Vec::new();
    let mut out = String::new();
    let mut root_closed = false;
    let mut rest = source.trim_start_matches(is_space);
    while !rest.is_empty() {
        if let Some(after) = after_comment(rest) {
            rest = after.trim_start_matches(is_space);
            continue;
        }
        if root_closed {
            return Err("has content after the root element".to_owned());
        }
        if !rest.starts_with('<') {
            return Err("contains text; only shapes are allowed".to_owned());
        }
        let (tag, after) = Tag::read(rest).ok_or(NOT_AN_ELEMENT)?;
        rest = after.trim_start_matches(is_space);
        let name = tag.name;
        if !ELEMENTS.contains(&name) {
            return Err(format!("uses the element <{name}>"));
        }
        if open.is_empty() && name != "svg" {
            return Err("does not start with <svg>".to_owned());
        }
        if tag.is_closing {
            if open.pop() != Some(name) {
                return Err(format!("closes <{name}> that is not open"));
            }
            out.extend(["</", name, ">"]);
        } else {
            let attributes = tag.write_attributes(open.is_empty())?;
            out.extend(["<", name, &attributes]);
            if tag.is_self_closing {
                out.push_str("/>");
            } else {
                out.push('>');
                open.push(name);
            }
        }
        root_closed = open.is_empty();
    }
    match open.last() {
        Some(name) => Err(format!("does not close <{name}>")),
        None if out.is_empty() => Err("is empty".to_owned()),
        None => Ok(out),
    }
}

struct Tag<'a> {
    name: &'a str,
    is_closing: bool,
    is_self_closing: bool,
    attributes: Vec<(&'a str, &'a str)>,
}

impl<'a> Tag<'a> {
    /// The tag at the start of a text, and what follows it.
    fn read(text: &'a str) -> Option<(Self, &'a str)> {
        let inside = text.strip_prefix('<')?;
        let (is_closing, inside) = match inside.strip_prefix('/') {
            Some(inside) => (true, inside),
            None => (false, inside),
        };
        let (name, mut rest) = read_name(inside)?;
        let mut attributes = Vec::new();
        loop {
            let next = rest.trim_start_matches(is_space);
            let (is_self_closing, end) = match next.strip_prefix('/') {
                Some(end) => (true, end),
                None => (false, next),
            };
            if let Some(after) = end.strip_prefix('>') {
                let tag = Self {
                    name,
                    is_closing,
                    is_self_closing,
                    attributes,
                };
                return Some((tag, after));
            }
            // An attribute stands apart from what is before it.
            if next.len() == rest.len() {
                return None;
            }
            let (attribute, after) = read_attribute(next)?;
            attributes.push(attribute);
            rest = after;
        }
    }

    fn write_attributes(&self, is_root: bool) -> Result<String, String> {
        let element = self.name;
        let mut out = String::new();
        let mut has_namespace = false;
        for (name, value) in &self.attributes {
            if !ATTRIBUTES.contains(name) {
                return Err(format!("uses the attribute {name} on <{element}>"));
            }
            if *name == "xmlns" {
                if !is_root || *value != SVG_NAMESPACE {
                    return Err("declares another namespace".to_owned());
                }
                has_namespace = true;
            } else if !is_safe_value(value) {
                return Err(format!("has an unsafe value in {name} on <{element}>"));
            }
            out.extend([" ", name, "=\"", value, "\""]);
        }
        // A mask image needs the namespace to be read as SVG.
        if is_root && !has_namespace {
            out.insert_str(0, &format!(" xmlns=\"{SVG_NAMESPACE}\""));
        }
        Ok(out)
    }
}

fn read_name(text: &str) -> Option<(&str, &str)> {
    let is_part = |char: char| char.is_ascii_alphanumeric() || char == '-';
    let end = text.find(|char| !is_part(char)).unwrap_or(text.len());
    let (name, rest) = text.split_at_checked(end)?;
    let starts_well = name.starts_with(|char: char| char.is_ascii_alphabetic());
    starts_well.then_some((name, rest))
}

/// `name="value"` or `name='value'`.
fn read_attribute(text: &str) -> Option<((&str, &str), &str)> {
    let (name, rest) = read_name(text)?;
    let rest = rest.trim_start_matches(is_space).strip_prefix('=')?;
    let rest = rest.trim_start_matches(is_space);
    let quote = rest.chars().next().filter(|char| "\"'".contains(*char))?;
    let (value, rest) = rest.strip_prefix(quote)?.split_once(quote)?;
    Some(((name, value), rest))
}

/// Numbers, colours by name or `#hex`, path data and transforms: no `:`, `&`, `<`, quotes or `;`, and no
/// `url(`.
fn is_safe_value(value: &str) -> bool {
    let is_safe = |char: char| char.is_ascii_alphanumeric() || " \t\n.,#%()+-".contains(char);
    let refers = value.split('(').rev().skip(1).any(|before| {
        let before = before.trim_end_matches(is_space).as_bytes();
        before
            .last_chunk::<3>()
            .is_some_and(|end| end.eq_ignore_ascii_case(b"url"))
    });
    value.chars().all(is_safe) && !refers
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sanitize(text: &str) -> Result<String, String> {
        sanitize_svg_icon(text.as_bytes())
    }

    #[test]
    fn shapes_and_presentation_attributes_are_kept_in_a_canonical_form() {
        let icon = r#"<?xml version="1.0" encoding="UTF-8"?>
          <!-- a box -->
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill='none' stroke="currentColor">
            <path d="M3 7l9-4 9 4v10l-9 4-9-4z" stroke-linejoin="round"/>
            <g transform="translate(1 1)"><circle cx="12" cy="12" r="2"></circle></g>
          </svg>"#;
        let expected = concat!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor">"#,
            r#"<path d="M3 7l9-4 9 4v10l-9 4-9-4z" stroke-linejoin="round"/>"#,
            r#"<g transform="translate(1 1)"><circle cx="12" cy="12" r="2"></circle></g></svg>"#
        );
        assert_eq!(sanitize(icon).as_deref(), Ok(expected));
        assert_eq!(
            sanitize(&format!("\u{feff}{icon}\n")).as_deref(),
            Ok(expected)
        );
    }

    #[test]
    fn the_namespace_a_mask_image_needs_is_added() {
        let icon = r#"<svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg>"#;
        let expected = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>"#;
        assert_eq!(sanitize(icon).as_deref(), Ok(expected));
    }

    #[test]
    fn anything_else_is_refused_with_the_reason() {
        for (icon, reason) in [
            (
                "<svg><script>alert(1)</script></svg>",
                "uses the element <script>",
            ),
            (
                r#"<svg onload="alert(1)"></svg>"#,
                "uses the attribute onload on <svg>",
            ),
            (
                r#"<svg><a href="https://x"><path d="M0 0"/></a></svg>"#,
                "uses the element <a>",
            ),
            (
                r#"<svg><image href="https://x/a.png"/></svg>"#,
                "uses the element <image>",
            ),
            (r##"<svg><use href="#a"/></svg>"##, "uses the element <use>"),
            (
                "<svg><foreignObject></foreignObject></svg>",
                "uses the element <foreignObject>",
            ),
            (
                "<svg><style>path{}</style></svg>",
                "uses the element <style>",
            ),
            (
                r#"<svg><path style="fill:red" d="M0 0"/></svg>"#,
                "uses the attribute style on <path>",
            ),
            (
                r#"<svg><path fill="url(#g)" d="M0 0"/></svg>"#,
                "has an unsafe value in fill on <path>",
            ),
            (
                r#"<svg><path fill="a(1) URL (#g)" d="M0 0"/></svg>"#,
                "has an unsafe value in fill on <path>",
            ),
            (
                r#"<svg><path fill="javascript:alert(1)" d="M0 0"/></svg>"#,
                "has an unsafe value in fill on <path>",
            ),
            (
                r#"<svg><path d="M0 0&#x3c;"/></svg>"#,
                "has an unsafe value in d on <path>",
            ),
            (
                r#"<svg xmlns:xlink="http://www.w3.org/1999/xlink"></svg>"#,
                NOT_AN_ELEMENT,
            ),
            (r#"<svg><path d="M0 0"fill="none"/></svg>"#, NOT_AN_ELEMENT),
            (
                r#"<svg xmlns="http://example.com/other"></svg>"#,
                "declares another namespace",
            ),
            (
                r#"<!DOCTYPE svg [<!ENTITY x "y">]><svg></svg>"#,
                NOT_AN_ELEMENT,
            ),
            ("<svg><![CDATA[x]]></svg>", NOT_AN_ELEMENT),
            ("<svg>text</svg>", "contains text; only shapes are allowed"),
            ("<path d='M0 0'/>", "does not start with <svg>"),
            ("<svg><g></svg>", "closes <svg> that is not open"),
            ("<svg><g>", "does not close <g>"),
            (
                "<svg></svg><svg></svg>",
                "has content after the root element",
            ),
            ("", "is empty"),
        ] {
            assert_eq!(sanitize(icon), Err(reason.to_owned()), "{icon}");
        }
    }

    #[test]
    fn files_that_are_too_large_or_not_text_are_refused() {
        let large = format!(
            "<svg>{}</svg>",
            "<g></g>".repeat(MAX_SVG_ICON_BYTES / 7 + 1)
        );
        assert_eq!(
            sanitize(&large),
            Err("is larger than 8192 bytes".to_owned())
        );
        let bytes = sanitize_svg_icon(&[0x3c, 0xff, 0x3e]);
        assert_eq!(bytes, Err("is not UTF-8 text".to_owned()));
    }
}
