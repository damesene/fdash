//! Shows plugin repositories, reads them again and downloads a plugin from one (ADR-0047).

use std::collections::HashMap;
use std::sync::Arc;

use fdash_application::plugins::PluginAdmin;
use fdash_application::ports::{
    AccessAction, AccessPolicy, AccessResource, PackageOrigin, PluginPackageManager,
    PluginPackageUpload, StagedPluginPackage,
};
use fdash_domain::{DomainError, DomainErrorCode, PluginSource, UserIdentity};

use super::offers::{offers, version_offer};
use super::{IndexVersion, PluginOffer, PluginRepositories, RepositoryState};

/// What the use cases need. They share one instance.
#[derive(Debug)]
pub(crate) struct RepositoryDeps {
    pub(crate) access: Arc<dyn AccessPolicy>,
    pub(crate) plugins: Arc<dyn PluginAdmin>,
    pub(crate) packages: Arc<dyn PluginPackageManager>,
    pub(crate) repositories: PluginRepositories,
}

/// A repository with what it offers this fdash.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RepositoryListing {
    pub(crate) state: RepositoryState,
    pub(crate) plugins: Vec<PluginOffer>,
}

impl RepositoryDeps {
    /// Asks the access policy for changing the instance.
    async fn check_manage(&self, identity: &UserIdentity) -> Result<(), DomainError> {
        let (action, resource) = (AccessAction::Manage, AccessResource::System);
        self.access.check(identity, action, resource).await
    }

    async fn listings(
        &self,
        states: Vec<RepositoryState>,
    ) -> Result<Vec<RepositoryListing>, DomainError> {
        let host = self.repositories.offer();
        let plugins = self.plugins.list().await?;
        let of_source = |source: PluginSource| {
            let views = plugins.iter();
            views.filter(move |view| view.plugin.source == source)
        };
        let is_builtin = |id: &str| {
            let mut builtin = of_source(PluginSource::Builtin);
            builtin.any(|view| view.plugin.id.as_str() == id)
        };
        let listings = states.into_iter().map(|state| {
            let own = of_source(PluginSource::Installed)
                .filter(|view| view.repository.as_deref() == Some(&*state.source.id))
                .map(|view| (view.plugin.id.as_str(), view.plugin.version.as_str()));
            let own: HashMap<_, _> = own.collect();
            let installed = |id: &str| own.get(id).map(|version| (*version).to_owned());
            let index = state.stored.as_ref().map(|stored| &stored.index);
            RepositoryListing {
                plugins: index.map_or_default(|index| offers(index, host, installed, is_builtin)),
                state,
            }
        });
        Ok(listings.collect())
    }
}

/// The repositories with what was read of them last. Asks nobody.
#[derive(Debug, Clone)]
pub(crate) struct ListPluginRepositories(pub(crate) Arc<RepositoryDeps>);

impl ListPluginRepositories {
    pub(crate) async fn execute(
        &self,
        identity: &UserIdentity,
    ) -> Result<Vec<RepositoryListing>, DomainError> {
        let deps = &self.0;
        deps.check_manage(identity).await?;
        let states = deps.repositories.list().await;
        deps.listings(states).await
    }
}

/// Reads the index of a repository again. That it cannot be read is part of the answer, not an error.
#[derive(Debug, Clone)]
pub(crate) struct RefreshPluginRepository(pub(crate) Arc<RepositoryDeps>);

impl RefreshPluginRepository {
    pub(crate) async fn execute(
        &self,
        identity: &UserIdentity,
        repository: &str,
        only_if_old: bool,
    ) -> Result<RepositoryListing, DomainError> {
        let deps = &self.0;
        deps.check_manage(identity).await?;
        let refreshed = deps.repositories.refresh(repository, only_if_old);
        let state = refreshed.await?;
        let mut listings = deps.listings(vec![state]).await?;
        listings.pop().ok_or_else(|| {
            let message = "The repository is gone";
            DomainError::new(DomainErrorCode::NotFound, message)
        })
    }
}

/// Downloads a version from a repository and stages it as an upload is staged: what the owner confirms with
/// `ConfirmPluginInstall` is what the package itself asks for.
#[derive(Debug, Clone)]
pub(crate) struct DownloadPlugin(pub(crate) Arc<RepositoryDeps>);

impl DownloadPlugin {
    pub(crate) async fn execute(
        &self,
        identity: &UserIdentity,
        repository: &str,
        plugin_id: &str,
        version: &str,
    ) -> Result<StagedPluginPackage, DomainError> {
        let deps = &self.0;
        deps.check_manage(identity).await?;
        let (repositories, packages) = (&deps.repositories, &deps.packages);
        // The index may name one that comes with fdash, which is never offered.
        let mut plugins = deps.plugins.list().await?.into_iter();
        if plugins.any(|view| {
            view.plugin.source == PluginSource::Builtin && view.plugin.id.as_str() == plugin_id
        }) {
            let message = format!("{plugin_id} comes with fdash");
            let error = DomainError::new(DomainErrorCode::NotFound, message);
            return Err(error.with_details([("pluginId", plugin_id.into())]));
        }
        let offered = repositories.version(repository, plugin_id, version);
        let offered = offered.await?;
        let checked = version_offer(
            &IndexVersion::Offered(offered.clone()),
            repositories.offer(),
        );
        if checked.misfit.is_some() {
            let message = format!("{plugin_id} {version} does not run on this fdash");
            let error = DomainError::new(DomainErrorCode::Conflict, message);
            return Err(error.with_details([("pluginId", plugin_id.into())]));
        }
        let known = deps.plugins.source_of(plugin_id);
        let is_other_source = known.is_other_than(Some(repository));
        let upload = PluginPackageUpload {
            file_name: format!("{plugin_id}-{version}.fdplug"),
            size_bytes: Some(offered.package.size),
            data: repositories.download(&offered).await?,
            origin: Some(PackageOrigin {
                repository: repository.to_owned(),
                plugin_id: plugin_id.to_owned(),
                version: version.to_owned(),
                // The same version from here is another package.
                replaces_same_version: is_other_source,
            }),
        };
        let staged = packages.stage_install(upload).await?;
        Ok(StagedPluginPackage {
            is_other_source,
            ..staged
        })
    }
}
