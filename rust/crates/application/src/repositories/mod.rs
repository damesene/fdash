//! Plugin repositories (ADR-0047): what their indexes say, what fits this fdash, and when they are read.

mod index;
mod offers;
mod service;

pub use index::{IndexPackage, IndexVersion, IndexedPlugin, OfferedVersion, PluginIndex};
pub use offers::{Misfit, PluginOffer, VersionOffer};
pub(crate) use offers::{offers, version_offer};
pub use service::{PluginRepositories, PluginRepositoriesDeps, RepositorySource, RepositoryState};
