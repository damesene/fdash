//! The rules of plugin repositories (ADR-0047): what their indexes say, what fits this fdash, when they are read,
//! and the ports to the outside.

mod index;
mod index_store;
mod offers;
mod repository_client;
mod service;
mod use_cases;

pub(crate) use index::{IndexPackage, IndexVersion, IndexedPlugin, OfferedVersion, PluginIndex};
pub(crate) use index_store::{PluginIndexStore, StoredIndex};
pub(crate) use offers::{Misfit, PluginOffer, VersionOffer};
pub(crate) use repository_client::{IndexAnswer, PluginRepositoryClient, RepositoryProblem};
pub(crate) use service::{
    PluginRepositories, PluginRepositoriesDeps, RepositorySource, RepositoryState,
};
pub(crate) use use_cases::{
    DownloadPlugin, ListPluginRepositories, RefreshPluginRepository, RepositoryDeps,
    RepositoryListing,
};
