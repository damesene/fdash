//! The forms and settings of plugins: their fields and the check of the values entered.

use std::collections::HashSet;

use fdash_json::{Json, JsonObject, Record, WireText, number_text};

use crate::errors::DomainError;

/// Plugin forms and settings (brief 8.6, 8.8): an object of string, number, integer, boolean and
/// array-of-strings fields, the JSON Schema subset the manifest schema in the contracts accepts. The
/// core checks every answer and every settings change against it before plugin code sees the values,
/// so a plugin never gets a value its schema does not allow. The titles and descriptions are for the
/// client that shows the form.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct FormSchema {
    pub title: Option<WireText>,
    pub properties: Record<FormField>,
    pub required: Vec<WireText>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct FormField {
    pub title: Option<WireText>,
    pub description: Option<WireText>,
    pub kind: FormFieldKind,
}

impl From<FormFieldKind> for FormField {
    fn from(kind: FormFieldKind) -> Self {
        Self {
            title: None,
            description: None,
            kind,
        }
    }
}

/// What a field takes.
#[derive(Debug, Clone, PartialEq)]
pub enum FormFieldKind {
    Text(TextField),
    Number(NumberField),
    Boolean {
        default: Option<bool>,
    },
    /// A list of texts, each one of `choices` when they are given.
    List {
        choices: Option<Vec<WireText>>,
        default: Option<Vec<WireText>>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TextField {
    pub default: Option<WireText>,
    /// `enum` of the schema.
    pub choices: Option<Vec<WireText>>,
    /// What the client shows for each of `choices` (`enumTitles`).
    pub choice_titles: Option<Vec<WireText>>,
    /// In UTF-16 units, as `max_length`.
    pub min_length: Option<u64>,
    pub max_length: Option<u64>,
    /// Settings only: stored, never sent back to the browser (brief 8.8).
    pub secret: bool,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct NumberField {
    /// The type `integer`: only whole numbers.
    pub whole: bool,
    pub default: Option<f64>,
    pub minimum: Option<f64>,
    pub maximum: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum FormValue {
    Text(WireText),
    Number(f64),
    Boolean(bool),
    List(Vec<WireText>),
}

pub type FormValues = Record<FormValue>;

text_enum! {
    /// Which fields a check wants.
    FormCheck {
        /// Every required field must be given and a required text must not be empty.
        Complete = "complete",
        /// Only the given fields are checked (a settings change, initial values of a form).
        Partial = "partial",
    }
}

/// Longest text and longest list a field takes, whatever the schema allows.
const MAX_TEXT_LENGTH: u64 = 65_536;
const MAX_LIST_ITEMS: usize = 1_000;

impl FormSchema {
    /// Checks values against the schema. Unknown fields are refused. Answers the values as typed form
    /// values, or `VALIDATION_ERROR` with `details.problems` (`{ key, message }` of each refused
    /// field).
    pub fn check(&self, input: &Json, mode: FormCheck) -> Result<FormValues, DomainError> {
        let Json::Object(input) = input else {
            return Err(DomainError::validation("Form values must be an object")
                .with_details([("problems", Json::List(Vec::new()))]));
        };
        let mut problems: Vec<(&WireText, String)> = Vec::new();
        let mut values = Vec::with_capacity(input.len());
        for (key, value) in input {
            let checked = self.field(key).map_or_else(
                || Err("Unknown field".to_owned()),
                |field| field.kind.check(value),
            );
            match checked {
                Ok(value) => values.push((key.clone(), value)),
                Err(message) => problems.push((key, message)),
            }
        }
        let values: FormValues = values.into_iter().collect();
        if mode == FormCheck::Complete {
            let mut given: HashSet<&WireText> = values
                .iter()
                .filter(|(_, value)| !matches!(value, FormValue::Text(text) if text.is_empty()))
                .map(|(key, _)| key)
                .chain(problems.iter().map(|(key, _)| *key))
                .collect();
            let missing = self.required.iter().filter(|key| given.insert(key));
            let missing: Vec<_> = missing.map(|key| (key, "Required".to_owned())).collect();
            problems.extend(missing);
        }
        if problems.is_empty() {
            return Ok(values);
        }
        let problems = problems.into_iter().map(problem_json).collect();
        Err(DomainError::validation("Some values are not valid")
            .with_details([("problems", Json::List(problems))]))
    }

    /// The defaults the schema declares, by field.
    pub fn defaults(&self) -> FormValues {
        self.properties
            .iter()
            .filter_map(|(key, field)| Some((key.clone(), field.kind.default_value()?)))
            .collect()
    }

    /// The fields marked `secret`: write-only from the browser's point of view (brief 8.8).
    pub fn secret_fields(&self) -> impl Iterator<Item = &WireText> {
        let is_secret =
            |field: &FormField| matches!(&field.kind, FormFieldKind::Text(text) if text.secret);
        self.properties
            .iter()
            .filter(move |(_, field)| is_secret(field))
            .map(|(key, _)| key)
    }

    fn field(&self, key: &WireText) -> Option<&FormField> {
        let mut fields = self.properties.iter();
        fields.find(|(name, _)| name == key).map(|(_, field)| field)
    }
}

fn problem_json((key, message): (&WireText, String)) -> Json {
    let problem: JsonObject = [("key", key.clone().into()), ("message", message.into())]
        .into_iter()
        .collect();
    Json::Object(problem)
}

impl FormFieldKind {
    fn default_value(&self) -> Option<FormValue> {
        match self {
            Self::Text(field) => field.default.clone().map(FormValue::Text),
            Self::Number(field) => field.default.map(FormValue::Number),
            Self::Boolean { default } => default.map(FormValue::Boolean),
            Self::List { default, .. } => default.clone().map(FormValue::List),
        }
    }

    /// The typed value, or why it is refused.
    fn check(&self, value: &Json) -> Result<FormValue, String> {
        match (self, value) {
            (Self::Text(field), Json::Text(text)) if length(text) <= MAX_TEXT_LENGTH => {
                field.check(text)?;
                Ok(FormValue::Text(text.clone()))
            }
            (Self::Text(_), _) => Err("A text is expected".to_owned()),
            (Self::Number(field), Json::Number(number)) if number.is_finite() => {
                field.check(*number)?;
                Ok(FormValue::Number(*number))
            }
            (Self::Number(_), _) => Err("A number is expected".to_owned()),
            (Self::Boolean { .. }, Json::Bool(value)) => Ok(FormValue::Boolean(*value)),
            (Self::Boolean { .. }, _) => Err("Yes or no is expected".to_owned()),
            (Self::List { choices, .. }, Json::List(items)) if items.len() <= MAX_LIST_ITEMS => {
                let items = items.iter().map(|item| list_item(item, choices.as_deref()));
                items.collect::<Result<_, _>>().map(FormValue::List)
            }
            (Self::List { .. }, _) => Err(LIST_EXPECTED.to_owned()),
        }
    }
}

const LIST_EXPECTED: &str = "A list of texts is expected";

fn list_item(item: &Json, choices: Option<&[WireText]>) -> Result<WireText, String> {
    match item.as_text() {
        Some(text) if length(text) <= MAX_TEXT_LENGTH => {
            if choices.is_some_and(|choices| !choices.contains(text)) {
                return Err(format!("Not a choice: {}", text.to_string_lossy()));
            }
            Ok(text.clone())
        }
        _ => Err(LIST_EXPECTED.to_owned()),
    }
}

impl TextField {
    fn check(&self, text: &WireText) -> Result<(), String> {
        let is_choice = |choices: &Vec<WireText>| choices.contains(text);
        if !self.choices.as_ref().is_none_or(is_choice) {
            return Err("Not one of the choices".to_owned());
        }
        let length = length(text);
        if let Some(least) = self.min_length.filter(|least| length < *least) {
            return Err(format!("At least {}", characters(least)));
        }
        if let Some(most) = self.max_length.filter(|most| length > *most) {
            return Err(format!("At most {}", characters(most)));
        }
        Ok(())
    }
}

impl NumberField {
    fn check(&self, number: f64) -> Result<(), String> {
        if self.whole && number.fract() != 0.0 {
            return Err("A whole number is expected".to_owned());
        }
        if let Some(minimum) = self.minimum.filter(|minimum| number < *minimum) {
            return Err(format!("At least {}", number_text(minimum)));
        }
        if let Some(maximum) = self.maximum.filter(|maximum| number > *maximum) {
            return Err(format!("At most {}", number_text(maximum)));
        }
        Ok(())
    }
}

/// `length` of a JavaScript string.
fn length(text: &WireText) -> u64 {
    text.units().map(|_| 1).sum()
}

fn characters(count: u64) -> String {
    if count == 1 {
        "1 character".to_owned()
    } else {
        format!("{count} characters")
    }
}
