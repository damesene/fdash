//! Counterpart of zod's parsing (`zod/v4/core/schemas.js`), for the issues only.

use super::checker::{Checker, Severity, Step};
use super::message::{
    Subject, number_text, out_of_range, unrecognized, wrong_tag, wrong_type, wrong_value,
};
use super::text::{format_issue, length_issue};
use super::{
    Bound, Field, Issue, LengthCheck, Literal, NumberCheck, OtherFields, Schema, TaggedOption,
    TextCheck, TextFormat,
};
use crate::json::{Json, JsonObject};
use crate::number::{MAX_SAFE_INTEGER, to_integer};
use crate::text::WireText;

pub(super) fn issues(schema: &'static Schema, value: Option<&Json>) -> Vec<Issue> {
    let mut checker = Checker::new();
    checker.check(schema, value);
    checker.into_issues()
}

impl<'a> Checker<'a> {
    fn check(&mut self, schema: &'static Schema, value: Option<&'a Json>) {
        match schema {
            Schema::Text { format, checks } => self.text(*format, checks, value),
            Schema::Number { whole, checks } => self.number(*whole, checks, value),
            Schema::Bool => self.shape("boolean", value, matches!(value, Some(Json::Bool(_)))),
            Schema::Null => self.shape("null", value, matches!(value, Some(Json::Null))),
            Schema::Unknown => self.shape("nonoptional", value, value.is_some()),
            Schema::Json => {
                if !value.is_some_and(is_json) {
                    self.add(Severity::Shape, "Invalid input".to_owned());
                }
            }
            Schema::Values(values) => {
                if !value.is_some_and(|value| values.iter().any(|known| known.equals(value))) {
                    self.add(Severity::Shape, wrong_value(values));
                }
            }
            Schema::List { item, checks } => self.list(item, checks, value),
            Schema::Tuple(items) => self.tuple(items, value),
            Schema::Object { fields, others } => match value {
                Some(Json::Object(object)) => self.object(fields, *others, object),
                _ => self.shape("object", value, false),
            },
            Schema::Record { key, value: item } => match value {
                Some(Json::Object(object)) => self.record(key, item, object),
                _ => self.shape("record", value, false),
            },
            Schema::Union(options) => self.union(options, value),
            Schema::Tagged { tag, options } => self.tagged(tag, options, value),
            Schema::Nullable(inner) => {
                if !matches!(value, Some(Json::Null)) {
                    self.check(inner, value);
                }
            }
        }
    }

    fn shape(&mut self, expected: &str, value: Option<&Json>, valid: bool) {
        if !valid {
            self.add(Severity::Shape, wrong_type(expected, value));
        }
    }

    fn text(
        &mut self,
        format: Option<TextFormat>,
        checks: &'static [TextCheck],
        value: Option<&Json>,
    ) {
        let text = value.and_then(Json::as_text);
        self.shape("string", value, text.is_some());
        if let Some(message) = format
            .zip(text)
            .and_then(|(format, text)| format_issue(format, text))
        {
            self.add(Severity::Check, message.to_owned());
        }
        for check in checks {
            match check {
                TextCheck::Length(check) => self.length(check, value),
                TextCheck::Pattern { pattern, message } => {
                    if text.is_some_and(|text| !pattern.is_match(text)) {
                        let own =
                            || format!("Invalid string: must match pattern /{}/", pattern.source());
                        self.add(Severity::Check, message.map_or_else(own, str::to_owned));
                    }
                }
            }
        }
    }

    fn length(&mut self, check: &LengthCheck, value: Option<&Json>) {
        if let Some(message) = length_issue(check, value) {
            self.add(Severity::Check, message);
        }
    }

    fn number(&mut self, whole: bool, checks: &'static [NumberCheck], value: Option<&Json>) {
        let Some(number) = value
            .and_then(Json::as_number)
            .filter(|number| number.is_finite())
        else {
            return self.shape("number", value, false);
        };
        if whole && number.fract() != 0.0 {
            return self.add(Severity::Final, wrong_type("int", value));
        }
        if whole && to_integer(number).is_none() {
            let (bound, limit) = if number > 0.0 {
                (Bound::Max, MAX_SAFE_INTEGER)
            } else {
                (Bound::Min, -MAX_SAFE_INTEGER)
            };
            self.add(
                Severity::Check,
                out_of_range(bound, Subject::WholeNumber, true, &limit.to_string()),
            );
        }
        for NumberCheck {
            bound,
            limit,
            inclusive,
        } in checks
        {
            let inside = match bound {
                Bound::Min => number > *limit,
                Bound::Max => number < *limit,
            };
            if !(inside || *inclusive && equal_numbers(number, *limit)) {
                let limit = number_text(*limit);
                self.add(
                    Severity::Check,
                    out_of_range(*bound, Subject::Number, *inclusive, &limit),
                );
            }
        }
    }

    fn list(
        &mut self,
        item: &'static Schema,
        checks: &'static [LengthCheck],
        value: Option<&'a Json>,
    ) {
        let start = self.found.len();
        if let Some(Json::List(items)) = value {
            // The items of a list that is too long are not looked at.
            let too_long = checks
                .iter()
                .find(|check| check.bound == Bound::Max && items.len() > check.limit);
            if let Some(message) = too_long.and_then(|check| length_issue(check, value)) {
                return self.add(Severity::Final, message);
            }
            for (index, value) in items.iter().enumerate() {
                self.at(Step::Index(index), |checker| {
                    checker.check(item, Some(value));
                });
            }
        } else {
            self.shape("array", value, false);
        }
        for check in checks {
            if !self.ended(start) {
                self.length(check, value);
            }
        }
    }

    fn tuple(&mut self, schemas: &'static [&'static Schema], value: Option<&'a Json>) {
        let Some(Json::List(items)) = value else {
            return self.shape("tuple", value, false);
        };
        let limit = schemas.len().to_string();
        if items.len() < schemas.len() {
            return self.add(
                Severity::Shape,
                out_of_range(Bound::Min, Subject::Items, true, &limit),
            );
        }
        if items.len() > schemas.len() {
            self.add(
                Severity::Shape,
                out_of_range(Bound::Max, Subject::Items, true, &limit),
            );
        }
        for (index, (schema, value)) in schemas.iter().zip(items).enumerate() {
            self.at(Step::Index(index), |checker| {
                checker.check(schema, Some(value));
            });
        }
    }

    fn object(&mut self, fields: &'static [Field], others: OtherFields, object: &'a JsonObject) {
        for field in fields {
            let value = object.get(field.name);
            if value.is_some() || field.required {
                self.at(Step::Name(field.name), |checker| {
                    checker.check(field.schema, value);
                });
            }
        }
        if others == OtherFields::Refused {
            let known = |key: &WireText| fields.iter().any(|field| *key == field.name);
            let unknown: Vec<&WireText> = object
                .iter()
                .map(|(key, _)| key)
                .filter(|key| !known(key))
                .collect();
            if !unknown.is_empty() {
                self.add(Severity::Check, unrecognized(&unknown));
            }
        }
    }

    fn record(
        &mut self,
        key_schema: &'static Schema,
        schema: &'static Schema,
        object: &'a JsonObject,
    ) {
        for (key, value) in object {
            let valid = key_schema.accepts(&Json::Text(key.clone()));
            self.at(Step::Key(key), |checker| {
                if valid {
                    checker.check(schema, Some(value));
                } else {
                    checker.add(Severity::Shape, "Invalid key in record".to_owned());
                }
            });
        }
    }

    fn union(&mut self, options: &'static [&'static Schema], value: Option<&'a Json>) {
        let start = self.found.len();
        let mut near = Vec::new();
        for option in options {
            self.check(option, value);
            if self.found.len() == start {
                return;
            }
            let stopped = self.stopped(start);
            let issues = self.found.split_off(start);
            if !stopped {
                near.push(issues);
            }
        }
        // The value has the shape of exactly one option: its issues say what is wrong.
        match near.pop() {
            Some(issues) if near.is_empty() => self.found.extend(issues),
            _ => self.add(Severity::Shape, "Invalid input".to_owned()),
        }
    }

    fn tagged(
        &mut self,
        tag: &'static str,
        options: &'static [TaggedOption],
        value: Option<&'a Json>,
    ) {
        let Some(Json::Object(object)) = value else {
            return self.shape("object", value, false);
        };
        let named = object.get(tag);
        let has_tag = |option: &&TaggedOption| {
            option
                .values
                .iter()
                .any(|known| named.is_some_and(|tag| known.equals(tag)))
        };
        if let Some(option) = options.iter().find(has_tag) {
            return self.check(option.schema, value);
        }
        let known = options.iter().flat_map(|option| option.values);
        self.at(Step::Name(tag), |checker| {
            checker.add(Severity::Shape, wrong_tag(known));
        });
    }
}

impl Literal {
    pub(crate) fn equals(&self, value: &Json) -> bool {
        match (self, value) {
            (Self::Text(known), Json::Text(text)) => text == known,
            (Self::Number(known), Json::Number(number)) => equal_numbers(*known, *number),
            (Self::Bool(known), Json::Bool(value)) => known == value,
            _ => false,
        }
    }
}

#[expect(clippy::float_cmp, reason = "JavaScript compares the same way")]
fn equal_numbers(left: f64, right: f64) -> bool {
    left == right
}

/// `z.json()` refuses only a number too large for JSON.
fn is_json(value: &Json) -> bool {
    match value {
        Json::Number(number) => number.is_finite(),
        Json::List(items) => items.iter().all(is_json),
        Json::Object(object) => object.iter().all(|(_, value)| is_json(value)),
        _ => true,
    }
}
