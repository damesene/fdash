//! A core with real plugins, for the tests of the plugin use cases.

use std::sync::Arc;

use fdash_application::plugins::{
    PluginAdmin as _, PluginCaller, PluginHostOffer, PluginManager, PluginManagerDeps,
    PluginManifestInfo,
};
use fdash_application::ports::{ByteSource, DiscoveredPlugin, PluginGuestAnswer, PluginGuestCall};
use fdash_application::testing::{
    FixedAccessPolicy, InMemoryPluginDiscovery, InMemoryPluginStateRepository, Recording, TestCore,
    discovered, run,
};
use fdash_application::use_cases::{UseCaseDeps, UseCases};
use fdash_domain::{DomainError, DomainErrorCode, PluginSource, UserId, UserIdentity};
use futures_util::TryStreamExt as _;

pub(crate) struct PluginCore {
    pub(crate) core: TestCore,
    pub(crate) plugins: Arc<PluginManager>,
    pub(crate) use_cases: UseCases,
    pub(crate) owner: UserIdentity,
    /// Every call into plugin code.
    pub(crate) calls: Recording<(String, PluginGuestCall)>,
}

impl PluginCore {
    pub(crate) fn new(packages: impl Into<Vec<DiscoveredPlugin>>) -> Self {
        let core = TestCore::new(FixedAccessPolicy::allow());
        Self::with(core, packages, |_| {})
    }

    /// `change` sets up what differs from `core`.
    pub(crate) fn with(
        core: TestCore,
        packages: impl Into<Vec<DiscoveredPlugin>>,
        change: impl FnOnce(&mut UseCaseDeps),
    ) -> Self {
        let mut deps = core.deps();
        let plugins = Arc::new(PluginManager::new(PluginManagerDeps {
            discovery: Arc::new(InMemoryPluginDiscovery(packages.into())),
            state: Arc::new(InMemoryPluginStateRepository::default()),
            events: core.events.clone(),
            logger: core.logger.clone(),
            offer: PluginHostOffer {
                api_versions: vec!["0.1.0".to_owned()],
                capabilities: vec!["jobs.drafts".to_owned()],
            },
            packages: deps.packages.clone(),
            kv: None,
        }));
        run(plugins.load()).unwrap();
        deps.plugins = plugins.clone();
        change(&mut deps);
        Self {
            use_cases: UseCases::new(deps),
            core,
            plugins,
            owner: UserIdentity::owner(),
            calls: Recording::default(),
        }
    }

    /// Plugin code answers calls with `answer`.
    pub(crate) fn answer_with(
        &self,
        answer: impl Fn(&PluginGuestCall, &PluginCaller) -> Result<PluginGuestAnswer, DomainError>
        + Send
        + Sync
        + 'static,
    ) {
        let calls = self.calls.clone();
        let hosts = &self.core.plugin_hosts;
        hosts.answer_with(move |plugin_id, call, caller| {
            let answer = answer(&call, caller);
            calls.push((plugin_id.to_owned(), call));
            answer
        });
    }

    pub(crate) fn run<T>(&self, future: impl Future<Output = T>) -> T {
        self.core.run(future)
    }

    pub(crate) fn disable(&self, plugin_id: &str) {
        run(self.plugins.disable(plugin_id)).unwrap();
    }
}

pub(crate) fn builtin(manifest: PluginManifestInfo) -> DiscoveredPlugin {
    discovered(manifest, PluginSource::Builtin)
}

pub(crate) fn guest() -> UserIdentity {
    UserIdentity {
        id: UserId::parse("guest").unwrap(),
        display_name: "Guest".to_owned(),
    }
}

/// The code of a refusal.
pub(crate) fn code<T>(result: &Result<T, DomainError>) -> Option<DomainErrorCode> {
    result.as_ref().err().map(|error| error.code)
}

pub(crate) fn plugin_error(reason: &str) -> DomainError {
    DomainError::new(DomainErrorCode::PluginError, "boom").with_details([("reason", reason.into())])
}

pub(crate) fn bytes_of(source: ByteSource) -> Vec<u8> {
    let chunks: Vec<_> = run(source.try_collect()).unwrap();
    chunks.concat()
}
