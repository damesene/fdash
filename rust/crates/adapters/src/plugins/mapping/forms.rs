//! Counterpart of the form schemas that TypeScript shares between the contracts and the domain.

use fdash_contracts::{
    self as dto, FormSchemaPropertiesValue, FormSchemaPropertiesValueNumberOrIntegerType,
};
use fdash_domain::{FormField, FormFieldKind, FormSchema, NumberField, TextField};

/// A form schema of a manifest or of a plugin's answer, with the titles the browser shows.
pub fn from_form_schema(schema: dto::FormSchema) -> FormSchema {
    let properties = schema.properties.into_iter();
    let required = schema.required.unwrap_or_default().into_iter();
    FormSchema {
        title: schema.title,
        properties: properties
            .map(|(key, field)| (key, form_field(field)))
            .collect(),
        required: required.map(Into::into).collect(),
    }
}

fn form_field(field: FormSchemaPropertiesValue) -> FormField {
    match field {
        FormSchemaPropertiesValue::String(field) => FormField {
            title: field.title,
            description: field.description,
            kind: FormFieldKind::Text(TextField {
                default: field.default,
                choices: field.r#enum,
                choice_titles: field.enum_titles,
                min_length: field.min_length,
                max_length: field.max_length,
                secret: field.secret.unwrap_or(false),
            }),
        },
        FormSchemaPropertiesValue::NumberOrInteger(field) => FormField {
            title: field.title,
            description: field.description,
            kind: FormFieldKind::Number(NumberField {
                whole: field.r#type == FormSchemaPropertiesValueNumberOrIntegerType::Integer,
                default: field.default,
                minimum: field.minimum,
                maximum: field.maximum,
            }),
        },
        FormSchemaPropertiesValue::Boolean(field) => FormField {
            title: field.title,
            description: field.description,
            kind: FormFieldKind::Boolean {
                default: field.default,
            },
        },
        FormSchemaPropertiesValue::Array(field) => FormField {
            title: field.title,
            description: field.description,
            kind: FormFieldKind::List {
                choices: field.items.r#enum,
                default: field.default,
            },
        },
    }
}

#[cfg(test)]
mod tests {
    use fdash_contracts::Contract as _;
    use fdash_json::Json;

    use super::*;

    #[test]
    fn a_form_keeps_its_titles_and_its_limits() {
        let schema = r#"{"type":"object","title":"Pack","required":["level"],"properties":{
            "name":{"type":"string","title":"Name","description":"Of the file","default":"a",
                "enum":["a","b"],"enumTitles":["A","B"],"minLength":1,"maxLength":9,"secret":true},
            "level":{"type":"integer","title":"Level","default":3,"minimum":1,"maximum":9},
            "ratio":{"type":"number"},
            "solid":{"type":"boolean","default":true},
            "kinds":{"type":"array","items":{"type":"string","enum":["x"]},"default":["x"]}
        }}"#;
        let schema = dto::FormSchema::parse(Json::parse(schema).unwrap()).unwrap();
        let texts = |texts: &[&str]| Some(texts.iter().map(|text| (*text).into()).collect());
        let field = |title: &str, kind| FormField {
            title: Some(title.into()),
            description: None,
            kind,
        };
        let name = FormField {
            description: Some("Of the file".into()),
            ..field(
                "Name",
                FormFieldKind::Text(TextField {
                    default: Some("a".into()),
                    choices: texts(&["a", "b"]),
                    choice_titles: texts(&["A", "B"]),
                    min_length: Some(1),
                    max_length: Some(9),
                    secret: true,
                }),
            )
        };
        let level = NumberField {
            whole: true,
            default: Some(3.0),
            minimum: Some(1.0),
            maximum: Some(9.0),
        };
        let kinds = FormFieldKind::List {
            choices: texts(&["x"]),
            default: texts(&["x"]),
        };
        let expected = FormSchema {
            title: Some("Pack".into()),
            required: vec!["level".into()],
            properties: [
                ("name", name),
                ("level", field("Level", FormFieldKind::Number(level))),
                (
                    "ratio",
                    FormFieldKind::Number(NumberField::default()).into(),
                ),
                (
                    "solid",
                    FormFieldKind::Boolean {
                        default: Some(true),
                    }
                    .into(),
                ),
                ("kinds", kinds.into()),
            ]
            .into_iter()
            .collect(),
        };
        assert_eq!(from_form_schema(schema), expected);
    }
}
