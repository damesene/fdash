//! The index of a plugin repository and what can go wrong with one (ADR-0047).

use fdash_application::ports::RepositoryProblem;
use fdash_application::repositories::{
    IndexPackage, IndexVersion, IndexedPlugin, OfferedVersion, PluginIndex,
};
use fdash_contracts as dto;

pub fn plugin_index_from_dto(index: dto::PluginIndex) -> PluginIndex {
    PluginIndex {
        name: index.name,
        homepage: index.homepage,
        plugins: index.plugins.into_iter().map(plugin_from_dto).collect(),
        skipped: index.skipped,
    }
}

fn plugin_from_dto(plugin: dto::IndexedPlugin) -> IndexedPlugin {
    IndexedPlugin {
        id: plugin.id,
        name: plugin.name,
        description: plugin.description,
        versions: plugin.versions.into_iter().map(version_from_dto).collect(),
    }
}

fn version_from_dto(version: dto::IndexVersion) -> IndexVersion {
    match version {
        dto::IndexVersion::WithdrawnIndexVersion(version) => IndexVersion::Withdrawn {
            version: version.version,
            reason: version.withdrawn,
        },
        dto::IndexVersion::OfferedIndexVersion(version) => IndexVersion::Offered(OfferedVersion {
            version: version.version,
            published: version.published,
            api: version.api.to_string_lossy().into_owned(),
            requires: version.requires.unwrap_or_default(),
            notes: version.notes,
            package: IndexPackage {
                url: version.package.url,
                size: version.package.size,
                sha256: version.package.sha256,
            },
        }),
    }
}

pub fn plugin_index_to_dto(index: &PluginIndex) -> dto::PluginIndex {
    dto::PluginIndex {
        name: index.name.clone(),
        homepage: index.homepage.clone(),
        plugins: index.plugins.iter().map(plugin_to_dto).collect(),
        skipped: index.skipped.clone(),
    }
}

fn plugin_to_dto(plugin: &IndexedPlugin) -> dto::IndexedPlugin {
    dto::IndexedPlugin {
        id: plugin.id.clone(),
        name: plugin.name.clone(),
        description: plugin.description.clone(),
        versions: plugin.versions.iter().map(version_to_dto).collect(),
    }
}

fn version_to_dto(version: &IndexVersion) -> dto::IndexVersion {
    match version {
        IndexVersion::Withdrawn { version, reason } => {
            dto::IndexVersion::WithdrawnIndexVersion(dto::WithdrawnIndexVersion {
                version: version.clone(),
                withdrawn: reason.clone(),
            })
        }
        IndexVersion::Offered(offered) => {
            let requires = (!offered.requires.is_empty()).then(|| offered.requires.clone());
            dto::IndexVersion::OfferedIndexVersion(dto::OfferedIndexVersion {
                version: offered.version.clone(),
                published: offered.published.clone(),
                api: offered.api.as_str().into(),
                requires,
                notes: offered.notes.clone(),
                package: index_package_to_dto(&offered.package),
            })
        }
    }
}

pub fn index_package_to_dto(package: &IndexPackage) -> dto::IndexPackage {
    dto::IndexPackage {
        url: package.url.clone(),
        size: package.size,
        sha256: package.sha256.clone(),
    }
}

pub fn repository_problem_to_dto(problem: RepositoryProblem) -> dto::RepositoryProblemDto {
    match problem {
        RepositoryProblem::NotAvailable => dto::RepositoryProblemDto::NotAvailable,
        RepositoryProblem::Unreachable => dto::RepositoryProblemDto::Unreachable,
        RepositoryProblem::ServerError => dto::RepositoryProblemDto::ServerError,
        RepositoryProblem::RefusedAddress => dto::RepositoryProblemDto::RefusedAddress,
        RepositoryProblem::InvalidIndex => dto::RepositoryProblemDto::InvalidIndex,
        RepositoryProblem::UnknownFormat => dto::RepositoryProblemDto::UnknownFormat,
        RepositoryProblem::TooLarge => dto::RepositoryProblemDto::TooLarge,
        RepositoryProblem::WrongSize => dto::RepositoryProblemDto::WrongSize,
        RepositoryProblem::WrongChecksum => dto::RepositoryProblemDto::WrongChecksum,
        RepositoryProblem::Interrupted => dto::RepositoryProblemDto::Interrupted,
    }
}

pub fn repository_problem_from_dto(problem: dto::RepositoryProblemDto) -> RepositoryProblem {
    match problem {
        dto::RepositoryProblemDto::NotAvailable => RepositoryProblem::NotAvailable,
        dto::RepositoryProblemDto::Unreachable => RepositoryProblem::Unreachable,
        dto::RepositoryProblemDto::ServerError => RepositoryProblem::ServerError,
        dto::RepositoryProblemDto::RefusedAddress => RepositoryProblem::RefusedAddress,
        dto::RepositoryProblemDto::InvalidIndex => RepositoryProblem::InvalidIndex,
        dto::RepositoryProblemDto::UnknownFormat => RepositoryProblem::UnknownFormat,
        dto::RepositoryProblemDto::TooLarge => RepositoryProblem::TooLarge,
        dto::RepositoryProblemDto::WrongSize => RepositoryProblem::WrongSize,
        dto::RepositoryProblemDto::WrongChecksum => RepositoryProblem::WrongChecksum,
        dto::RepositoryProblemDto::Interrupted => RepositoryProblem::Interrupted,
    }
}
