//! Each route asks the access policy and refuses a broken request.

use std::sync::Arc;

use fdash_application::testing::{InMemoryPluginPackageManager, TestCore, test_manifest};
use fdash_contracts::RouteName;
use fdash_core_api::ApiRequest;
use fdash_core_api::modules::ModuleRoute;
use fdash_core_api::testing::route_problems;
use fdash_json::Json;

use super::fakes::{
    InMemoryPluginIndexStore, indexed_plugin, offered_version, plugin_index, repository_deps,
};
use crate::api::routes;

/// A repository that offers `tidy` 1.0.0.
fn connect(core: &TestCore) -> Vec<ModuleRoute> {
    let store = InMemoryPluginIndexStore::default();
    let versions = vec![offered_version("1.0.0", "^0.6.0")];
    store.seed(plugin_index(vec![indexed_plugin("tidy", versions)]));
    let mut packages = InMemoryPluginPackageManager::default();
    let package = ("tidy-1.0.0.fdplug".to_owned(), test_manifest("tidy"));
    packages.packages = [package].into();
    let mut deps = repository_deps(core, core.plugins.clone(), Arc::default(), Arc::new(store));
    deps.packages = Arc::new(packages);
    routes(deps)
}

fn probe(name: RouteName) -> Option<ApiRequest> {
    let json = |text| Some(Json::parse(text).unwrap());
    let params = json(r#"{"id":"fdash"}"#);
    let request = ApiRequest::default();
    Some(match name {
        RouteName::ListPluginRepositories => request,
        RouteName::RefreshPluginRepository => ApiRequest {
            params,
            body: json(r#"{"when":"now"}"#),
            ..request
        },
        RouteName::DownloadPlugin => ApiRequest {
            params,
            body: json(r#"{"pluginId":"tidy","version":"1.0.0"}"#),
            ..request
        },
        _ => return None,
    })
}

#[test]
fn every_route_asks_the_policy_and_refuses_a_broken_request() {
    assert_eq!(route_problems(connect, probe), [""; 0]);
}
