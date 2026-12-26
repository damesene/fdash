//! Which versions of a plugin fdash offers, and which is an update (ADR-0047, 3 and 4).

use fdash_application::plugins::{PluginHostOffer, missing_capability_names};
use fdash_domain::{SemanticVersion, satisfies_range};

use super::{IndexVersion, IndexedPlugin, OfferedVersion, PluginIndex};

/// Why a version does not run on this fdash.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Misfit {
    Api { needs: String, has: Vec<String> },
    Capabilities { missing: Vec<String> },
}

/// A version of the index and whether it can be installed here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct VersionOffer {
    pub(crate) version: IndexVersion,
    pub(crate) is_prerelease: bool,
    pub(crate) misfit: Option<Misfit>,
}

impl VersionOffer {
    fn fits(&self) -> bool {
        matches!(self.version, IndexVersion::Offered(_)) && self.misfit.is_none()
    }
}

/// A plugin of a repository as this fdash offers it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PluginOffer {
    pub(crate) plugin: IndexedPlugin,
    pub(crate) versions: Vec<VersionOffer>,
    /// The newest stable version that fits.
    pub(crate) offered: Option<String>,
    /// A newer version for the one installed from this repository.
    pub(crate) update: Option<String>,
}

/// What an index offers here. `installed` answers the version of a plugin that came from this repository;
/// `is_builtin` names those that come with fdash and are never offered.
pub(super) fn offers(
    index: &PluginIndex,
    host: &PluginHostOffer,
    installed: impl Fn(&str) -> Option<String>,
    is_builtin: impl Fn(&str) -> bool,
) -> Vec<PluginOffer> {
    let plugins = index
        .plugins
        .iter()
        .filter(|plugin| !is_builtin(&plugin.id));
    let offers = plugins.map(|plugin| {
        let versions = plugin.versions.iter();
        let versions: Vec<_> = versions
            .map(|version| version_offer(version, host))
            .collect();
        let has = installed(&plugin.id);
        PluginOffer {
            offered: newest(&versions, |offer, _| !offer.is_prerelease),
            update: has.and_then(|has| update(&versions, &has)),
            versions,
            plugin: plugin.clone(),
        }
    });
    offers.collect()
}

pub(super) fn version_offer(version: &IndexVersion, host: &PluginHostOffer) -> VersionOffer {
    let number = SemanticVersion::parse(version.version());
    VersionOffer {
        is_prerelease: number.is_some_and(|number| !number.prerelease.is_empty()),
        misfit: match version {
            IndexVersion::Offered(offered) => misfit(offered, host),
            IndexVersion::Withdrawn { .. } => None,
        },
        version: version.clone(),
    }
}

/// The rules of the manifest check (`check_manifest`) that need no more than what the index says. The package is
/// checked as a whole when it is there.
fn misfit(version: &OfferedVersion, host: &PluginHostOffer) -> Option<Misfit> {
    let mut has = host.api_versions.iter();
    if !has.any(|has| satisfies_range(has, &version.api)) {
        return Some(Misfit::Api {
            needs: version.api.clone(),
            has: host.api_versions.clone(),
        });
    }
    let missing = missing_capability_names(&version.requires, host);
    let missing: Vec<_> = missing.map(str::to_owned).collect();
    (!missing.is_empty()).then_some(Misfit::Capabilities { missing })
}

/// Only who has a pre-release is offered newer ones.
fn update(versions: &[VersionOffer], installed: &str) -> Option<String> {
    let installed = SemanticVersion::parse(installed)?;
    let takes_prereleases = !installed.prerelease.is_empty();
    newest(versions, |offer, number| {
        number.precedence(&installed).is_gt() && (takes_prereleases || !offer.is_prerelease)
    })
}

fn newest(
    versions: &[VersionOffer],
    is_wanted: impl Fn(&VersionOffer, &SemanticVersion) -> bool,
) -> Option<String> {
    let fitting = versions.iter().filter(|offer| offer.fits());
    let numbered = fitting.filter_map(|offer| {
        let number = SemanticVersion::parse(offer.version.version())?;
        is_wanted(offer, &number).then_some((number, offer.version.version()))
    });
    let newest = numbered.max_by(|(left, _), (right, _)| left.precedence(right));
    newest.map(|(_, version)| version.to_owned())
}

#[cfg(test)]
mod tests {
    use fdash_application::plugins::PluginHostOffer;

    use super::{Misfit, PluginOffer, offers};
    use crate::tests::fakes::{indexed_plugin, offered_version, plugin_index, withdrawn_version};

    fn offer(versions: &[(&str, &str)], installed: Option<&str>) -> PluginOffer {
        let versions = versions.iter().map(|(version, api)| match *api {
            "withdrawn" => withdrawn_version(version, "Broken"),
            api => offered_version(version, api),
        });
        let index = plugin_index(vec![indexed_plugin("tidy", versions.collect())]);
        let host = PluginHostOffer {
            api_versions: vec!["0.6.0".to_owned()],
            capabilities: Vec::new(),
        };
        let installed = |_: &str| installed.map(str::to_owned);
        offers(&index, &host, installed, |_| false).remove(0)
    }

    const VERSIONS: [(&str, &str); 6] = [
        ("3.0.0", "^0.7.0"),
        ("2.1.0", "withdrawn"),
        ("2.1.0-beta.2", "^0.6.0"),
        ("2.0.0", "^0.6.0"),
        ("1.10.0", "^0.6.0"),
        ("1.9.0", "^0.6.0"),
    ];

    #[test]
    fn offers_the_newest_stable_version_that_fits() {
        assert_eq!(offer(&VERSIONS, None).offered.as_deref(), Some("2.0.0"));
        assert_eq!(offer(&[("1.0.0-a", "^0.6.0")], None).offered, None);
        assert_eq!(offer(&[("1.0.0", "^0.5.0")], None).offered, None);
    }

    #[test]
    fn an_update_is_newer_and_a_prerelease_only_for_who_has_one() {
        for (installed, update) in [
            (None, None),
            (Some("1.9.0"), Some("2.0.0")),
            (Some("1.10.0"), Some("2.0.0")),
            (Some("2.0.0"), None),
            (Some("2.1.0-beta.1"), Some("2.1.0-beta.2")),
            (Some("2.0.0-beta.1"), Some("2.1.0-beta.2")),
            (Some("2.1.0-beta.2"), None),
            // The one that was withdrawn is not taken back to an older one.
            (Some("2.1.0"), None),
            (Some("unknown"), None),
        ] {
            let offered = offer(&VERSIONS, installed).update;
            assert_eq!(offered.as_deref(), update, "{installed:?}");
        }
    }

    #[test]
    fn says_why_a_version_does_not_fit() {
        let misfits: Vec<_> = offer(&VERSIONS, None)
            .versions
            .into_iter()
            .map(|version| version.misfit)
            .collect();
        let api = Misfit::Api {
            needs: "^0.7.0".to_owned(),
            has: vec!["0.6.0".to_owned()],
        };
        assert_eq!(misfits, [Some(api), None, None, None, None, None]);
    }

    #[test]
    fn a_missing_capability_is_named() {
        let mut version = offered_version("1.0.0", "^0.6.0");
        if let super::IndexVersion::Offered(offered) = &mut version {
            offered.requires = vec!["tasks".to_owned(), "teleport".to_owned()];
        }
        let host = PluginHostOffer {
            api_versions: vec!["0.6.0".to_owned()],
            capabilities: vec!["tasks".to_owned()],
        };
        let offer = super::version_offer(&version, &host);
        let missing = vec!["teleport".to_owned()];
        assert_eq!(offer.misfit, Some(Misfit::Capabilities { missing }));
    }

    #[test]
    fn a_builtin_plugin_is_never_offered() {
        let index = plugin_index(vec![indexed_plugin(
            "tidy",
            vec![offered_version("1.0.0", "*")],
        )]);
        let host = PluginHostOffer {
            api_versions: vec!["0.6.0".to_owned()],
            capabilities: Vec::new(),
        };
        assert_eq!(offers(&index, &host, |_| None, |id| id == "tidy"), []);
    }
}
