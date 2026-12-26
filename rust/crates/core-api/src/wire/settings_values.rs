//! Personal settings as the core keeps them, a value for each field: a setting of a module is a field of its own,
//! `<module>.<name>`, which is an entry of `modules` on the wire (ADR-0053).

use fdash_contracts::{USER_SETTINGS_DEFAULTS, UserSettingsSetDto, Wire as _};
use fdash_json::{Json, JsonObject};

use super::from_path_dto;

const MODULES: &str = "modules";

/// What each setting is until the user chooses.
pub fn default_settings() -> JsonObject {
    let defaults = Json::parse(USER_SETTINGS_DEFAULTS).ok();
    let defaults = defaults.and_then(|defaults| defaults.as_object().cloned());
    settings_fields(defaults.unwrap_or_default())
}

/// The fields of settings as they are on the wire.
pub(crate) fn settings_fields(settings: JsonObject) -> JsonObject {
    let fields = settings.into_iter().flat_map(|(key, value)| match value {
        Json::Object(settings) if key == MODULES => settings.into_iter().collect(),
        value => vec![(key, value)],
    });
    fields.collect()
}

/// Settings as they are on the wire; the inverse of [`settings_fields`].
pub(crate) fn settings_of(fields: JsonObject) -> JsonObject {
    let of_module = |key: &fdash_json::WireText| key.to_string_lossy().contains('.');
    let (modules, own): (Vec<_>, Vec<_>) = fields.into_iter().partition(|(key, _)| of_module(key));
    let modules = (!modules.is_empty()).then(|| {
        let settings = modules.into_iter().collect();
        (MODULES.into(), Json::Object(settings))
    });
    own.into_iter().chain(modules).collect()
}

/// Whether fdash can use stored values. Only what the values are is asked, not the limits a request has, so
/// tightening the contract never makes a stored file unreadable; a field nobody knows any more is no problem.
pub fn check_stored_settings(values: &JsonObject) -> Result<(), String> {
    let settings = Json::Object(settings_of(values.clone()));
    let settings = UserSettingsSetDto::read(settings).map_err(|error| error.to_string())?;
    let home = settings.home_folder.as_ref().map(from_path_dto);
    home.transpose().map_err(|error| error.message)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use fdash_json::{Json, JsonObject};

    use super::{check_stored_settings, default_settings, settings_fields, settings_of};

    fn object(text: &str) -> JsonObject {
        Json::parse(text).unwrap().as_object().unwrap().clone()
    }

    #[test]
    fn every_setting_has_a_default_the_home_folder_none() {
        let defaults = default_settings();
        assert_eq!(defaults.get("theme"), Some(&"system".into()));
        assert_eq!(defaults.get("thumbnails.shown"), Some(&Json::Bool(true)));
        assert!(defaults.get("homeFolder").is_none() && defaults.get("modules").is_none());
    }

    #[test]
    fn a_setting_of_a_module_is_a_field_of_its_own() {
        let settings = object(r#"{"theme":"dark","modules":{"a.b":1,"a.c":"x"}}"#);
        let fields = object(r#"{"theme":"dark","a.b":1,"a.c":"x"}"#);
        assert_eq!(settings_fields(settings.clone()), fields);
        assert_eq!(settings_of(fields), settings);
        assert_eq!(
            settings_of(object(r#"{"theme":"dark"}"#)),
            object(r#"{"theme":"dark"}"#)
        );
    }

    #[test]
    fn stored_values_of_another_kind_are_refused_and_unknown_fields_are_not() {
        let check = |text| check_stored_settings(&object(text));
        assert_eq!(
            check(r#"{"theme":"dark","gone":{"a":1},"old.module":true}"#),
            Ok(())
        );
        assert!(check(r#"{"theme":"sepia"}"#).is_err());
        assert!(check(r#"{"showHidden":"yes"}"#).is_err());
        assert!(check(r#"{"homeFolder":{"rootId":"m","segments":[".."]}}"#).is_err());
    }
}
