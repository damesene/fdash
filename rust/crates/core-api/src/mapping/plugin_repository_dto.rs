//! Plugin repositories as the API answers them (ADR-0047).

use fdash_application::repositories::{IndexVersion, Misfit, PluginOffer, VersionOffer};
use fdash_application::use_cases::RepositoryListing;
use fdash_contracts::{
    PluginMisfitApi, PluginMisfitCapabilities, PluginMisfitDto, PluginRepositoryDto,
    RepositoryPluginDto, RepositoryPluginVersionDto,
};
use fdash_json::WireText;

use super::values::timestamp;
use crate::wire::repository_problem_to_dto;

pub(crate) fn repository_to_dto(listing: &RepositoryListing) -> PluginRepositoryDto {
    let state = &listing.state;
    let index = state.stored.as_ref().map(|stored| &stored.index);
    let read_at = state.stored.as_ref().map(|stored| stored.read_at);
    let url: WireText = state.source.url.as_str().into();
    PluginRepositoryDto {
        id: state.source.id.clone(),
        name: index.map_or_else(|| url.clone(), |index| index.name.clone()),
        url,
        homepage: index.and_then(|index| index.homepage.clone()),
        standard: state.source.is_standard,
        read_at: read_at.map(timestamp),
        problem: state.problem.map(repository_problem_to_dto),
        plugins: listing.plugins.iter().map(plugin_to_dto).collect(),
        skipped: index.map_or_else(Vec::new, |index| index.skipped.clone()),
    }
}

fn plugin_to_dto(offer: &PluginOffer) -> RepositoryPluginDto {
    let text = |version: &String| version.as_str().into();
    RepositoryPluginDto {
        id: offer.plugin.id.clone(),
        name: offer.plugin.name.clone(),
        description: offer.plugin.description.clone(),
        offered: offer.offered.as_ref().map(text),
        update: offer.update.as_ref().map(text),
        versions: offer.versions.iter().map(version_to_dto).collect(),
    }
}

fn version_to_dto(offer: &VersionOffer) -> RepositoryPluginVersionDto {
    let (offered, withdrawn) = match &offer.version {
        IndexVersion::Offered(offered) => (Some(offered), None),
        IndexVersion::Withdrawn { reason, .. } => (None, Some(reason.clone())),
    };
    let published = offered.and_then(|offered| offered.published.as_deref());
    RepositoryPluginVersionDto {
        version: offer.version.version().into(),
        prerelease: offer.is_prerelease,
        published: published.map(Into::into),
        notes: offered.and_then(|offered| offered.notes.clone()),
        size: offered.map(|offered| offered.package.size),
        misfit: offer.misfit.as_ref().map(misfit_to_dto),
        withdrawn,
    }
}

fn misfit_to_dto(misfit: &Misfit) -> PluginMisfitDto {
    let texts = |texts: &[String]| texts.iter().map(|text| text.as_str().into()).collect();
    match misfit {
        Misfit::Api { needs, has } => PluginMisfitDto::Api(PluginMisfitApi {
            needs: needs.as_str().into(),
            has: texts(has),
        }),
        Misfit::Capabilities { missing } => {
            PluginMisfitDto::Capabilities(PluginMisfitCapabilities {
                missing: texts(missing),
            })
        }
    }
}
