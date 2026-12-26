//! The settings of plugins, secrets among them.

use fdash_application::plugins::PluginManifestInfo;
use fdash_application::ports::PluginSettingsRepository as _;
use fdash_application::testing::test_manifest;
use fdash_application::use_cases::PluginSettingsView;
use fdash_application::{SettingsChange, SettingsDocument};
use fdash_domain::{
    DeviceKind, DomainError, DomainErrorCode, FormFieldKind, FormSchema, FormValue, FormValues,
    NumberField, TextField,
};
use fdash_json::{Json, JsonObject, Record};

use super::plugin_core::{PluginCore, builtin, code};

fn schema() -> FormSchema {
    let api_key = TextField {
        secret: true,
        ..TextField::default()
    };
    let folder = TextField {
        default: Some("{title} ({year})".into()),
        min_length: Some(1),
        ..TextField::default()
    };
    let retries = NumberField {
        whole: true,
        minimum: Some(0.0),
        maximum: Some(5.0),
        ..NumberField::default()
    };
    let fields = [
        ("apiKey", FormFieldKind::Text(api_key)),
        ("folderTemplate", FormFieldKind::Text(folder)),
        ("retries", FormFieldKind::Number(retries)),
    ];
    FormSchema {
        properties: fields
            .map(|(key, kind)| (key, kind.into()))
            .into_iter()
            .collect(),
        required: vec!["folderTemplate".into()],
        ..FormSchema::default()
    }
}

fn setup() -> PluginCore {
    let mut movies: PluginManifestInfo = test_manifest("movies");
    movies.contributes.settings = Some(schema());
    PluginCore::new([movies, test_manifest("plain")].map(builtin))
}

impl PluginCore {
    fn settings(&self, plugin_id: &str) -> Result<PluginSettingsView, DomainError> {
        let get = &self.use_cases.get_plugin_settings;
        self.run(get.execute(&self.owner, plugin_id))
    }

    fn update(
        &self,
        set: &[(&str, Json)],
        clear: &[&str],
        base_revision: u64,
    ) -> Result<PluginSettingsView, DomainError> {
        self.change(None, set, clear, base_revision)
    }

    fn change(
        &self,
        device: Option<DeviceKind>,
        set: &[(&str, Json)],
        clear: &[&str],
        base_revision: u64,
    ) -> Result<PluginSettingsView, DomainError> {
        let cleared = clear.iter().map(|key| (*key, Json::Null));
        let values = set.iter().cloned().chain(cleared).collect();
        let change = SettingsChange::of(device, values);
        let update = &self.use_cases.update_plugin_settings;
        self.run(update.execute(&self.owner, "movies", change, base_revision))
    }

    fn stored(&self) -> JsonObject {
        let stored = self.run(self.core.plugin_settings.get("movies"));
        stored.unwrap().value.values
    }
}

fn retries(count: f64) -> FormValues {
    [("retries", FormValue::Number(count))]
        .into_iter()
        .collect()
}

fn has_key(is_set: bool) -> Record<bool> {
    [("apiKey", is_set)].into_iter().collect()
}

#[test]
fn stores_a_secret_and_answers_only_whether_it_is_set() {
    let test = setup();
    let expected = PluginSettingsView {
        plugin_id: "movies".to_owned(),
        revision: 0,
        schema: schema(),
        values: FormValues::default(),
        phone: FormValues::default(),
        secrets: has_key(false),
    };
    assert_eq!(test.settings("movies"), Ok(expected.clone()));
    let set = [("apiKey", "s3cret".into()), ("retries", 2.into())];
    let saved = test.update(&set, &[], 0).unwrap();
    let expected = PluginSettingsView {
        revision: 1,
        values: retries(2.0),
        secrets: has_key(true),
        ..expected
    };
    assert_eq!(saved, expected);
    assert_eq!(test.settings("movies"), Ok(expected.clone()));
    // Plugin code reads the secret (through `settings.get`).
    assert_eq!(test.stored(), set.into_iter().collect());
    let cleared = test.update(&[], &["apiKey", "retries"], 1).unwrap();
    let expected = PluginSettingsView {
        revision: 2,
        values: FormValues::default(),
        secrets: has_key(false),
        ..expected
    };
    assert_eq!(cleared, expected);
}

fn problem(key: &str, message: &str) -> Json {
    let problem = [("key", key.into()), ("message", message.into())];
    Json::List(vec![Json::Object(problem.into_iter().collect())])
}

fn problems(result: Result<PluginSettingsView, DomainError>) -> Option<Json> {
    let error = result.unwrap_err();
    assert_eq!(error.code, DomainErrorCode::ValidationError);
    error.details?.get("problems").cloned()
}

#[test]
fn refuses_values_the_schema_does_not_allow_and_a_stale_revision() {
    let test = setup();
    let unknown = test.update(
        &[("retries", 9.into()), ("other", 1.into())],
        &["nothing"],
        0,
    );
    assert_eq!(problems(unknown), Some(problem("nothing", "Unknown field")));
    let range = test.update(&[("retries", 9.into())], &[], 0);
    assert_eq!(problems(range), Some(problem("retries", "At most 5")));
    let empty = test.update(&[("folderTemplate", "".into())], &[], 0);
    assert_eq!(code(&empty), Some(DomainErrorCode::ValidationError));
    test.update(&[("retries", 1.into())], &[], 0).unwrap();
    let stale = test.update(&[("retries", 3.into())], &[], 0).unwrap_err();
    assert_eq!(stale.code, DomainErrorCode::Conflict);
    let current = stale.details.unwrap().get("currentRevision").cloned();
    assert_eq!(current, Some(1.into()));
    assert_eq!(test.stored(), [("retries", 1.into())].into_iter().collect());
}

#[test]
fn leaves_out_stored_values_that_no_longer_fit_the_schema() {
    let test = setup();
    let old: JsonObject = [("dropped", 1.into()), ("retries", "many".into())]
        .into_iter()
        .collect();
    let stored = SettingsDocument {
        values: old.clone(),
        sets: [(DeviceKind::Phone.as_str(), old)].into_iter().collect(),
    };
    let repository = &test.core.plugin_settings;
    test.run(repository.save("movies", stored, 0)).unwrap();
    let read = test.settings("movies").unwrap();
    assert_eq!(read.values, FormValues::default());
    assert_eq!(read.phone, FormValues::default());
    let saved = test.update(&[("retries", 2.into())], &[], 1).unwrap();
    assert_eq!(saved.values, retries(2.0));
}

#[test]
fn has_no_settings_to_read_of_a_plugin_without_them() {
    let test = setup();
    let read = test.settings("plain");
    assert_eq!(code(&read), Some(DomainErrorCode::NotFound));
    let update = &test.use_cases.update_plugin_settings;
    let change = SettingsChange::default();
    let changed = test.run(update.execute(&test.owner, "plain", change, 0));
    assert_eq!(code(&changed), Some(DomainErrorCode::NotFound));
}

#[test]
fn a_phone_has_only_what_differs_there() {
    let test = setup();
    let phone = Some(DeviceKind::Phone);
    test.update(&[("retries", 2.into())], &[], 0).unwrap();
    // The number of Everywhere and the default of the text say the same as the phone.
    let same = [
        ("retries", 2.into()),
        ("folderTemplate", "{title} ({year})".into()),
    ];
    let saved = test.change(phone, &same, &[], 1).unwrap();
    assert_eq!(saved.phone, FormValues::default());
    let saved = test
        .change(phone, &[("retries", 3.into())], &[], 2)
        .unwrap();
    assert_eq!((saved.values, saved.phone), (retries(2.0), retries(3.0)));
    let back = test.change(phone, &[], &["retries"], 3).unwrap();
    assert_eq!(
        (back.values, back.phone),
        (retries(2.0), FormValues::default())
    );
}

#[test]
fn a_phone_has_no_secret_of_its_own_and_only_values_the_schema_allows() {
    let test = setup();
    let phone = Some(DeviceKind::Phone);
    let message = "A secret is the same for every device";
    let secret = test.change(phone, &[("apiKey", "s3cret".into())], &[], 0);
    assert_eq!(problems(secret), Some(problem("apiKey", message)));
    let cleared = test.change(phone, &[], &["apiKey"], 0);
    assert_eq!(problems(cleared), Some(problem("apiKey", message)));
    let range = test.change(phone, &[("retries", 9.into())], &[], 0);
    assert_eq!(problems(range), Some(problem("retries", "At most 5")));
    assert_eq!(test.settings("movies").unwrap().revision, 0);
}

#[test]
fn a_value_of_the_phone_goes_when_its_field_has_become_a_secret() {
    let test = setup();
    let own = [("apiKey", "old".into()), ("retries", 3.into())];
    let stored = SettingsDocument {
        values: JsonObject::default(),
        sets: [(DeviceKind::Phone.as_str(), own.into_iter().collect())]
            .into_iter()
            .collect(),
    };
    let repository = &test.core.plugin_settings;
    test.run(repository.save("movies", stored, 0)).unwrap();
    test.update(&[("folderTemplate", "{title}".into())], &[], 1)
        .unwrap();
    let left = test.run(repository.get("movies")).unwrap().value.sets;
    let phone: JsonObject = [("retries", 3.into())].into_iter().collect();
    assert_eq!(left.get(DeviceKind::Phone.as_str()), Some(&phone));
}
