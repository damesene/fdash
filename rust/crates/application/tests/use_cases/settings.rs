//! Changes of personal settings and their events.

use fdash_application::testing::{FixedAccessPolicy, TestCore};
use fdash_application::{CoreEvent, SettingsChange, SettingsSet};
use fdash_domain::{DomainErrorCode, UserIdentity};
use fdash_json::Json;

use super::plugin_core::code;

#[test]
fn announces_a_change_with_its_new_revision_and_nothing_for_a_refused_one() {
    let core = TestCore::new(FixedAccessPolicy::allow());
    let (use_cases, owner) = (core.use_cases(), UserIdentity::owner());
    let update = |show_hidden| {
        let shown = [("showHidden", Json::Bool(show_hidden))];
        let change = SettingsChange::of(None, shown.into_iter().collect());
        core.run(use_cases.update_settings.execute(&owner, change, 0))
    };
    let updated = update(true).unwrap();
    let shown = updated.value.values.get("showHidden");
    assert_eq!(shown, Some(&Json::Bool(true)));
    let read = core.run(use_cases.get_settings.execute(&owner)).unwrap();
    assert_eq!(read, updated);
    let changed = CoreEvent::SettingsChanged {
        user_id: owner.id.clone(),
        revision: updated.revision,
    };
    assert_eq!(core.events.events.take(), [changed]);
    assert_eq!(code(&update(false)), Some(DomainErrorCode::Conflict));
    assert!(core.events.events.is_empty());
}

#[test]
fn a_set_keeps_what_differs_from_everywhere_and_from_the_defaults() {
    let core = TestCore::new(FixedAccessPolicy::allow());
    let (use_cases, owner) = (core.use_cases(), UserIdentity::owner());
    let update = |set, fields: &str, base| {
        let fields = Json::parse(fields).unwrap().as_object().unwrap().clone();
        let change = SettingsChange::of(set, fields);
        let updated = use_cases.update_settings.execute(&owner, change, base);
        core.run(updated).unwrap().value
    };
    let phone = Some(SettingsSet::Phone);
    let text = |values: Option<&fdash_json::JsonObject>| {
        values.map(|values| Json::Object(values.clone()).to_text())
    };
    update(None, r#"{"keymap":{"a":["F1"]}}"#, 0);
    let fields = r#"{"theme":"system","keymap":{"a":["F1"],"b":["F2"]}}"#;
    let settings = update(phone, fields, 1);
    let keys = r#"{"keymap":{"b":["F2"]}}"#.to_owned();
    assert_eq!(text(settings.set(SettingsSet::Phone)), Some(keys));
    let values = r#"{"keymap":{"a":["F1"]}}"#.to_owned();
    assert_eq!(text(Some(&settings.values)), Some(values));
    let settings = update(phone, r#"{"keymap":null}"#, 2);
    assert_eq!(settings.set(SettingsSet::Phone), None);
}
