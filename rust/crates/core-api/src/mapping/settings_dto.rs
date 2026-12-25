//! Personal settings to and from the API.

use fdash_application::{Revisioned, SettingsChange, SettingsDocument, SettingsSet};
use fdash_contracts::{
    MODULE_SETTINGS, ReadError, SettingsSetQuery, UserSettingsPatch, UserSettingsResponse,
    UserSettingsResponseSets, Wire,
};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::{Json, JsonObject, WireText};

use crate::wire::{default_settings, from_path_dto, settings_fields, settings_of};

/// The set a request names; Everywhere without one.
pub(crate) fn settings_set(query: &SettingsSetQuery) -> Option<SettingsSet> {
    query.set.then_some(SettingsSet::Phone)
}

/// Personal settings as `GET` and `PATCH /me/settings` answer them (brief 13): every setting has a value for
/// Everywhere, and a set has what differs.
pub(crate) fn to_settings_response(
    settings: Revisioned<SettingsDocument>,
) -> Result<UserSettingsResponse, DomainError> {
    let Revisioned { revision, value } = settings;
    let phone = value.set(SettingsSet::Phone).cloned().unwrap_or_default();
    let everywhere = default_settings().into_iter().chain(usable(value.values));
    let sets = UserSettingsResponseSets {
        phone: read(usable(phone).collect())?,
    };
    Ok(UserSettingsResponse {
        revision,
        settings: read(everywhere.collect())?,
        sets,
    })
}

/// Without the settings of modules that are gone, and those of which a module no longer takes the value.
fn usable(fields: JsonObject) -> impl Iterator<Item = (WireText, Json)> {
    let fields = fields.into_iter();
    fields.filter(|(key, value)| !is_of_module(key) || takes(key, value))
}

fn is_of_module(key: &WireText) -> bool {
    key.to_string_lossy().contains('.')
}

fn takes(key: &WireText, value: &Json) -> bool {
    let mut settings = MODULE_SETTINGS.iter();
    settings.any(|(name, schema)| key == *name && schema.check(Some(value)).is_empty())
}

/// The stored values were checked when they were read.
fn read<T: Wire>(fields: JsonObject) -> Result<T, DomainError> {
    let failed = |error: ReadError| {
        DomainError::new(
            DomainErrorCode::IoError,
            format!("Unusable settings: {error}"),
        )
    };
    T::read(Json::Object(settings_of(fields))).map_err(failed)
}

/// The change a `PATCH /me/settings` body asks for; `null` puts a setting back.
pub(crate) fn to_settings_change(
    set: Option<SettingsSet>,
    body: &UserSettingsPatch,
) -> Result<SettingsChange, DomainError> {
    if let Some(Some(home)) = &body.home_folder {
        from_path_dto(home)?;
    }
    let Json::Object(settings) = body.to_json() else {
        return Err(refused("Settings must be an object"));
    };
    let fields = settings_fields(settings);
    let is_unknown = |(key, value): &&(WireText, Json)| {
        let known = MODULE_SETTINGS.iter().any(|(name, _)| key == *name);
        is_of_module(key)
            && !(if *value == Json::Null {
                known
            } else {
                takes(key, value)
            })
    };
    let unknown: Vec<_> = fields.iter().filter(is_unknown).collect();
    if !unknown.is_empty() {
        let problems = unknown.into_iter().map(|(key, _)| {
            let message = "No such setting of a module, or not one of its values";
            let problem = [("key", key.clone().into()), ("message", message.into())];
            Json::Object(problem.into_iter().collect())
        });
        return Err(refused("Some values are not valid")
            .with_details([("problems", Json::List(problems.collect()))]));
    }
    Ok(SettingsChange::of(set, fields))
}

fn refused(message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::ValidationError, message)
}

#[cfg(test)]
mod tests {
    use fdash_application::{Revisioned, SettingsChange, SettingsDocument, SettingsSet};
    use fdash_contracts::{Contract as _, UserSettingsPatch, Wire as _};
    use fdash_domain::DomainError;
    use fdash_json::{Json, JsonObject};

    use super::{to_settings_change, to_settings_response};

    fn object(text: &str) -> JsonObject {
        Json::parse(text).unwrap().as_object().unwrap().clone()
    }

    fn change(body: &str) -> Result<SettingsChange, DomainError> {
        let body = UserSettingsPatch::parse(Json::parse(body).unwrap()).unwrap();
        to_settings_change(None, &body)
    }

    #[test]
    fn a_change_has_the_fields_it_names_and_null_puts_one_back() {
        let body = r#"{"theme":"dark","homeFolder":null,"modules":{"thumbnails.shown":false}}"#;
        let fields = change(body).unwrap().fields;
        let expected = [
            ("theme", Some("dark".into())),
            ("homeFolder", None),
            ("thumbnails.shown", Some(Json::Bool(false))),
        ];
        assert_eq!(fields, expected.into_iter().collect());
        let back = change(r#"{"modules":{"thumbnails.shown":null}}"#).unwrap();
        assert_eq!(
            back.fields,
            [("thumbnails.shown", None)].into_iter().collect()
        );
    }

    #[test]
    fn a_change_of_an_unknown_setting_of_a_module_is_refused() {
        for module in [
            r#""gone.shown":true"#,
            r#""thumbnails.shown":"no""#,
            r#""gone.shown":null"#,
        ] {
            let refused = change(&format!(r#"{{"modules":{{{module}}}}}"#)).unwrap_err();
            assert!(
                refused.details.unwrap().get("problems").is_some(),
                "{module}"
            );
        }
    }

    #[test]
    fn an_answer_has_every_setting_and_in_a_set_only_what_differs() {
        let values = r#"{"theme":"dark","gone.shown":1,"thumbnails.shown":"odd","unknown":1}"#;
        let phone = r#"{"density":"comfortable","thumbnails.shown":false}"#;
        let settings = Revisioned {
            revision: 3,
            value: SettingsDocument {
                values: object(values),
                sets: [(SettingsSet::Phone.as_str(), object(phone))]
                    .into_iter()
                    .collect(),
            },
        };
        let answer = to_settings_response(settings).unwrap().to_json();
        let answer = answer.as_object().unwrap();
        let everywhere = answer.get("settings").and_then(Json::as_object).unwrap();
        assert_eq!(everywhere.get("theme"), Some(&"dark".into()));
        assert_eq!(everywhere.get("density"), Some(&"compact".into()));
        let modules = Json::Object(object(r#"{"thumbnails.shown":true}"#));
        assert_eq!(everywhere.get("modules"), Some(&modules));
        let sets = r#"{"phone":{"density":"comfortable","modules":{"thumbnails.shown":false}}}"#;
        assert_eq!(answer.get("sets").unwrap().to_text(), sets);
    }
}
