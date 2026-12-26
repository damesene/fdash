//! The stored data of plugins and its limits.

use std::sync::Arc;

use fdash_application::SettingsDocument;
use fdash_application::plugins::{
    MAX_PLUGIN_KEY_UNITS, MAX_PLUGIN_STORE_BYTES, MAX_PLUGIN_VALUE_BYTES, PluginStore,
    PluginStoreAccess, PluginStoreCaller, PluginStoreRequest, StoreScope,
};
use fdash_application::ports::{PluginKvScope, PluginKvStore as _, PluginSettingsRepository};
use fdash_application::testing::{
    FakePluginAdmin, InMemoryPluginKvStore, InMemoryPluginSettingsRepository, run, test_manifest,
    test_plugin,
};
use fdash_domain::{
    DeviceKind, DomainError, DomainErrorCode, FormFieldKind, FormSchema, PluginId, TextField,
    UserId, UserIdentity,
};
use fdash_json::{Json, JsonObject};

struct Setup {
    store: PluginStore,
    kv: Arc<InMemoryPluginKvStore>,
    settings: Arc<InMemoryPluginSettingsRepository>,
    plugins: Arc<FakePluginAdmin>,
}

impl Setup {
    fn new() -> Self {
        let settings = Arc::new(InMemoryPluginSettingsRepository::default());
        let kv = Arc::new(InMemoryPluginKvStore::default());
        let store = PluginStore::new(kv.clone(), settings.clone());
        let plugins = Arc::new(FakePluginAdmin::default());
        let checksum = test_plugin(test_manifest("checksum"));
        plugins.plugins.lock().unwrap().push(checksum);
        store.connect(plugins.clone());
        Self {
            store,
            kv,
            settings,
            plugins,
        }
    }

    fn ask(
        &self,
        caller: &PluginStoreCaller,
        request: PluginStoreRequest,
    ) -> Result<Option<Json>, DomainError> {
        run(self.store.handle(caller, request))
    }
}

fn caller(plugin_id: &str, user_id: UserId) -> PluginStoreCaller {
    let plugin_id = PluginId::parse(plugin_id).unwrap();
    PluginStoreCaller {
        plugin_id,
        user_id,
        device: None,
    }
}

fn owner() -> PluginStoreCaller {
    caller("checksum", UserIdentity::owner().id)
}

fn get(scope: StoreScope, key: &str) -> PluginStoreRequest {
    let key = key.into();
    PluginStoreRequest::KvGet { scope, key }
}

fn set(scope: StoreScope, key: &str, value: &str) -> PluginStoreRequest {
    let (key, value) = (key.into(), Json::parse(value).unwrap());
    PluginStoreRequest::KvSet { scope, key, value }
}

#[test]
fn keeps_user_data_per_user_and_plugin_and_global_data_per_plugin() {
    let setup = Setup::new();
    let (user, global) = (StoreScope::User, StoreScope::Global);
    let other = caller("checksum", UserId::parse("other").unwrap());
    let one = r#"{"n":1}"#;
    assert_eq!(setup.ask(&owner(), set(user, "k", one)), Ok(None));
    let shared = Ok(Some(Json::from("shared")));
    setup
        .ask(&owner(), set(global, "k", r#""shared""#))
        .unwrap();
    let own = setup.ask(&owner(), get(user, "k"));
    assert_eq!(own, Ok(Some(Json::parse(one).unwrap())));
    assert_eq!(setup.ask(&other, get(user, "k")), Ok(None));
    assert_eq!(setup.ask(&other, get(global, "k")), shared);
    let other_plugin = caller("other", UserIdentity::owner().id);
    assert_eq!(setup.ask(&other_plugin, get(global, "k")), Ok(None));
}

#[test]
fn lists_keys_by_prefix_and_deletes() {
    let setup = Setup::new();
    let scope = StoreScope::User;
    for key in ["b", "a1", "a2"] {
        setup.ask(&owner(), set(scope, key, "1")).unwrap();
    }
    let list = |prefix: Option<&str>| {
        let prefix = prefix.map(Into::into);
        let request = PluginStoreRequest::KvList { scope, prefix };
        setup.ask(&owner(), request).unwrap().unwrap()
    };
    let delete = |key: &str| {
        let key = key.into();
        setup.ask(&owner(), PluginStoreRequest::KvDelete { scope, key })
    };
    assert_eq!(list(Some("a")).to_text(), r#"["a1","a2"]"#);
    assert_eq!(delete("a1"), Ok(None));
    assert_eq!(delete("missing"), Ok(None));
    assert_eq!(list(None).to_text(), r#"["a2","b"]"#);
}

#[test]
fn refuses_empty_and_long_keys_and_values_over_the_limit() {
    let setup = Setup::new();
    let code = |key: &str, value: Json| {
        let key = key.into();
        let scope = StoreScope::User;
        let request = PluginStoreRequest::KvSet { scope, key, value };
        setup.ask(&owner(), request).err().map(|error| error.code)
    };
    let refused = Some(DomainErrorCode::ValidationError);
    assert_eq!(code("", Json::Null), refused);
    // A character outside the BMP counts twice.
    let longest = "\u{1f600}".repeat(MAX_PLUGIN_KEY_UNITS / 2);
    assert_eq!(code(&longest, Json::Null), None);
    assert_eq!(code(&format!("{longest}k"), Json::Null), refused);
    // The quotes count as well.
    let largest = "é".repeat(MAX_PLUGIN_VALUE_BYTES / 2 - 1);
    assert_eq!(code("big", largest.clone().into()), None);
    assert_eq!(code("big", format!("{largest}k").into()), refused);
}

#[test]
fn all_data_of_a_plugin_has_a_limit_whatever_the_scope() {
    let setup = Setup::new();
    // All but four bytes, with the key and the quotes.
    let most = usize::try_from(MAX_PLUGIN_STORE_BYTES).unwrap() - 4 - 3;
    let (key, value) = ("k".into(), "x".repeat(most).into());
    let filled = setup
        .kv
        .set("checksum", &PluginKvScope::Global, &key, value, u64::MAX);
    assert_eq!(run(filled), Ok(true));
    let own = |value| setup.ask(&owner(), set(StoreScope::User, "k", value));
    let full = own(r#""xy""#).unwrap_err();
    assert_eq!(full.code, DomainErrorCode::ValidationError);
    assert_eq!(
        full.message,
        "A plugin may store at most 67108864 bytes in all"
    );
    assert_eq!(own(r#""x""#), Ok(None));
    let other = caller("other", UserIdentity::owner().id);
    let other = setup.ask(&other, set(StoreScope::User, "k", r#""xy""#));
    assert_eq!(other, Ok(None));
}

#[test]
fn gives_plugin_code_its_settings() {
    let setup = Setup::new();
    let settings = || {
        let answer = setup.ask(&owner(), PluginStoreRequest::SettingsGet);
        answer.unwrap().unwrap().to_text()
    };
    assert_eq!(settings(), "{}");
    let stored = SettingsDocument {
        values: [("algorithm", Json::from("sha256"))].into_iter().collect(),
        ..SettingsDocument::default()
    };
    run(setup.settings.save("checksum", stored, 0)).unwrap();
    assert_eq!(settings(), r#"{"algorithm":"sha256"}"#);
}

impl Setup {
    /// Stores a text and a number for Everywhere, and others of both for the phone.
    fn save_sets(&self) {
        let phone: JsonObject = [("algorithm", "md5".into()), ("limit", 2.into())]
            .into_iter()
            .collect();
        let stored = SettingsDocument {
            values: [("algorithm", "sha256".into()), ("limit", 1.into())]
                .into_iter()
                .collect(),
            sets: [(DeviceKind::Phone.as_str(), phone)].into_iter().collect(),
        };
        run(self.settings.save("checksum", stored, 0)).unwrap();
    }

    fn settings_on(&self, device: Option<DeviceKind>) -> String {
        let caller = PluginStoreCaller { device, ..owner() };
        let answer = self.ask(&caller, PluginStoreRequest::SettingsGet);
        answer.unwrap().unwrap().to_text()
    }
}

#[test]
fn gives_plugin_code_the_settings_of_the_device_it_is_called_from() {
    let setup = Setup::new();
    setup.save_sets();
    let everywhere = setup.settings_on(None);
    assert_eq!(everywhere, r#"{"algorithm":"sha256","limit":1}"#);
    let phone = setup.settings_on(Some(DeviceKind::Phone));
    assert_eq!(phone, r#"{"algorithm":"md5","limit":2}"#);
}

#[test]
fn gives_a_phone_the_secret_of_everywhere_whatever_it_had_before_the_field_became_one() {
    let setup = Setup::new();
    setup.save_sets();
    let secret = TextField {
        secret: true,
        ..TextField::default()
    };
    let schema = FormSchema {
        properties: [("algorithm", FormFieldKind::Text(secret).into())]
            .into_iter()
            .collect(),
        ..FormSchema::default()
    };
    setup.plugins.plugins.lock().unwrap()[0].settings = Some(schema);
    let phone = setup.settings_on(Some(DeviceKind::Phone));
    assert_eq!(phone, r#"{"algorithm":"sha256","limit":2}"#);
}
