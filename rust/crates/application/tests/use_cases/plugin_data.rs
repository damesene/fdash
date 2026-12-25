//! What a plugin's pages reach of the plugin's store (ADR-0046).

use fdash_application::ports::{PluginKvScope, PluginKvStore as _};
use fdash_application::testing::{run, test_manifest};
use fdash_application::use_cases::PageStoreRequest;
use fdash_application::use_cases::PageStoreRequest::{Delete, Get, List, Set};
use fdash_domain::{DomainError, DomainErrorCode, UserIdentity};
use fdash_json::Json;

use super::plugin_core::{PluginCore, builtin, code, guest};

fn setup(capabilities: &[&str]) -> PluginCore {
    let plugin = |id: &str| {
        let mut manifest = test_manifest(id);
        manifest.capabilities.uses = capabilities.iter().map(|name| (*name).to_owned()).collect();
        builtin(manifest)
    };
    PluginCore::new([plugin("shelf"), plugin("other")])
}

impl PluginCore {
    fn ask(
        &self,
        user: &UserIdentity,
        plugin: &str,
        request: PageStoreRequest,
    ) -> Result<Option<Json>, DomainError> {
        self.run(
            self.use_cases
                .use_plugin_data
                .execute(user, plugin, request),
        )
    }
}

#[test]
fn a_page_reaches_only_what_its_plugin_stored_for_the_user() {
    let test = setup(&["frame.kv"]);
    let key = || "film".into();
    let kv = &test.core.plugin_kv;
    for (scope, value) in [
        (PluginKvScope::Global, "for all"),
        (PluginKvScope::User(guest().id), "a guest's"),
    ] {
        let key = key();
        let set = kv.set("shelf", &scope, &key, value.into(), 1000);
        assert_eq!(run(set), Ok(true));
    }
    let owner = &test.owner;
    assert_eq!(test.ask(owner, "shelf", Get { key: key() }), Ok(None));
    let list = |plugin| test.ask(owner, plugin, List { prefix: None });
    assert_eq!(list("shelf"), Ok(Some(Json::List(vec![]))));

    let value = Json::from("mine");
    let set = Set {
        key: key(),
        value: value.clone(),
    };
    assert_eq!(test.ask(owner, "shelf", set), Ok(None));
    assert_eq!(
        test.ask(owner, "shelf", Get { key: key() }),
        Ok(Some(value))
    );
    assert_eq!(list("shelf"), Ok(Some(Json::List(vec!["film".into()]))));
    assert_eq!(list("other"), Ok(Some(Json::List(vec![]))));

    assert_eq!(test.ask(owner, "shelf", Delete { key: key() }), Ok(None));
    assert_eq!(test.ask(owner, "shelf", Get { key: key() }), Ok(None));
    let shared = run(kv.get("shelf", &PluginKvScope::Global, &key()));
    assert_eq!(shared, Ok(Some("for all".into())));
}

#[test]
fn a_page_is_refused_without_the_capability_when_its_plugin_is_off_and_over_the_limits() {
    let get = || Get { key: "a".into() };
    let test = setup(&["frame.tasks"]);
    let refused = test.ask(&test.owner, "shelf", get());
    assert_eq!(code(&refused), Some(DomainErrorCode::PermissionDenied));
    let test = setup(&["frame.kv"]);
    let empty = test.ask(&test.owner, "shelf", Get { key: "".into() });
    assert_eq!(code(&empty), Some(DomainErrorCode::ValidationError));
    test.disable("shelf");
    let off = test.ask(&test.owner, "shelf", get());
    assert_eq!(code(&off), Some(DomainErrorCode::PluginError));
}
