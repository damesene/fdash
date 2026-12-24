//! Counterpart of `packages/application/src/plugins/plugin-store.test.ts`.

use std::sync::Arc;

use fdash_application::plugins::{
    MAX_PLUGIN_KEY_UNITS, MAX_PLUGIN_VALUE_BYTES, PluginStore, PluginStoreAccess,
    PluginStoreCaller, PluginStoreRequest, StoreScope,
};
use fdash_application::ports::{PluginSettingsChange, PluginSettingsRepository};
use fdash_application::testing::{InMemoryPluginKvStore, InMemoryPluginSettingsRepository, run};
use fdash_domain::{DomainError, DomainErrorCode, PluginId, UserId, UserIdentity};
use fdash_json::Json;

struct Setup {
    store: PluginStore,
    settings: Arc<InMemoryPluginSettingsRepository>,
}

impl Setup {
    fn new() -> Self {
        let settings = Arc::new(InMemoryPluginSettingsRepository::default());
        let kv = Arc::new(InMemoryPluginKvStore::default());
        let store = PluginStore::new(kv, settings.clone());
        Self { store, settings }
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
    PluginStoreCaller { plugin_id, user_id }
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
fn gives_plugin_code_its_settings() {
    let setup = Setup::new();
    let settings = || {
        let answer = setup.ask(&owner(), PluginStoreRequest::SettingsGet);
        answer.unwrap().unwrap().to_text()
    };
    assert_eq!(settings(), "{}");
    let set = [("algorithm", Json::from("sha256"))].into_iter().collect();
    let remove = Vec::new();
    let change = PluginSettingsChange { set, remove };
    run(setup.settings.update("checksum", change, 0)).unwrap();
    assert_eq!(settings(), r#"{"algorithm":"sha256"}"#);
}
