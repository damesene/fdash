//! Counterpart of `formSchemaToDto` and `formValuesToDto` in
//! `packages/core-api/src/mapping/plugin-dto.ts`.

use fdash_contracts::{
    FormSchema as FormSchemaDto, FormSchemaPropertiesValue, FormSchemaPropertiesValueArray,
    FormSchemaPropertiesValueArrayItems, FormSchemaPropertiesValueBoolean,
    FormSchemaPropertiesValueNumberOrInteger, FormSchemaPropertiesValueNumberOrIntegerType,
    FormSchemaPropertiesValueString, FormValueDto, FormValuesDto,
};
use fdash_domain::{FormField, FormFieldKind, FormSchema, FormValue, FormValues};

/// A form schema with the titles and descriptions a client shows.
pub(crate) fn form_schema_to_dto(schema: &FormSchema) -> FormSchemaDto {
    let required = schema.required.iter().filter_map(|key| key.as_str());
    let required: Vec<_> = required.map(str::to_owned).collect();
    let properties = schema.properties.iter();
    FormSchemaDto {
        title: schema.title.clone(),
        properties: properties
            .map(|(key, field)| (key.clone(), field_to_dto(field)))
            .collect(),
        required: (!required.is_empty()).then_some(required),
    }
}

fn field_to_dto(field: &FormField) -> FormSchemaPropertiesValue {
    let title = field.title.clone();
    let description = field.description.clone();
    match &field.kind {
        FormFieldKind::Text(text) => {
            FormSchemaPropertiesValue::String(FormSchemaPropertiesValueString {
                title,
                description,
                default: text.default.clone(),
                r#enum: text.choices.clone(),
                enum_titles: text.choice_titles.clone(),
                min_length: text.min_length,
                max_length: text.max_length,
                secret: text.secret.then_some(true),
            })
        }
        FormFieldKind::Number(number) => {
            let types = [
                FormSchemaPropertiesValueNumberOrIntegerType::Number,
                FormSchemaPropertiesValueNumberOrIntegerType::Integer,
            ];
            let [any, whole] = types;
            FormSchemaPropertiesValue::NumberOrInteger(FormSchemaPropertiesValueNumberOrInteger {
                r#type: if number.whole { whole } else { any },
                title,
                description,
                default: number.default,
                minimum: number.minimum,
                maximum: number.maximum,
            })
        }
        FormFieldKind::Boolean { default } => {
            FormSchemaPropertiesValue::Boolean(FormSchemaPropertiesValueBoolean {
                title,
                description,
                default: *default,
            })
        }
        FormFieldKind::List { choices, default } => {
            FormSchemaPropertiesValue::Array(FormSchemaPropertiesValueArray {
                title,
                description,
                items: FormSchemaPropertiesValueArrayItems {
                    r#enum: choices.clone(),
                },
                default: default.clone(),
            })
        }
    }
}

pub(crate) fn form_values_to_dto(values: &FormValues) -> FormValuesDto {
    let value_to_dto = |value: &FormValue| match value {
        FormValue::Text(text) => FormValueDto::Text(text.clone()),
        FormValue::Number(number) => FormValueDto::Number(*number),
        FormValue::Boolean(value) => FormValueDto::Bool(*value),
        FormValue::List(items) => FormValueDto::List(items.clone()),
    };
    let values = values.iter();
    values
        .map(|(key, value)| (key.clone(), value_to_dto(value)))
        .collect()
}

#[cfg(test)]
mod tests {
    use fdash_contracts::Wire as _;
    use fdash_domain::{FormField, FormFieldKind, FormSchema, NumberField, TextField};

    use super::form_schema_to_dto;

    #[test]
    fn keeps_what_a_client_shows_of_a_form() {
        let choice = FormFieldKind::Text(TextField {
            choices: Some(vec!["a".into()]),
            choice_titles: Some(vec!["Letter A".into()]),
            ..TextField::default()
        });
        let choice = FormField {
            title: Some("Letter".into()),
            description: Some("Which one".into()),
            ..choice.into()
        };
        let number = FormFieldKind::Number(NumberField {
            whole: true,
            ..NumberField::default()
        });
        let schema = FormSchema {
            title: Some("Pack".into()),
            properties: [("letter", choice), ("level", number.into())]
                .into_iter()
                .collect(),
            required: vec!["letter".into()],
        };
        assert_eq!(
            form_schema_to_dto(&schema).to_json_text(),
            concat!(
                r#"{"type":"object","title":"Pack","properties":{"#,
                r#""letter":{"type":"string","title":"Letter","description":"Which one","enum":["a"],"enumTitles":["Letter A"]},"#,
                r#""level":{"type":"integer"}},"required":["letter"]}"#
            )
        );
    }
}
