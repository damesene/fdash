//! Reads the index of a plugin repository part by part, so that one broken entry does not spoil the others.

use std::collections::HashSet;

use fdash_application::ports::RepositoryProblem;
use fdash_contracts::{
    Contract as _, IndexVersion, IndexedPlugin, Issue, PLUGIN_INDEX_FORMAT_VERSION, PluginIndex,
    PluginIndexEntry, PluginIndexFile,
};
use fdash_domain::SemanticVersion;
use fdash_json::{Json, WireText, to_integer};

use super::address::AllowedAddresses;

/// As many as the contract takes, and as long.
const MAX_SKIPPED: usize = 100;
const MAX_SKIPPED_CHARACTERS: usize = 300;

/// The index in `bytes`, its versions the newest first. What is broken is left out and named in `skipped`.
/// The problem comes with a text for the log.
pub(super) fn read_index(
    bytes: &[u8],
    allowed: &AllowedAddresses,
) -> Result<PluginIndex, (RepositoryProblem, String)> {
    let invalid = |detail: String| (RepositoryProblem::InvalidIndex, detail);
    let text = str::from_utf8(bytes).map_err(|_| invalid("it is not UTF-8".to_owned()))?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let json = Json::parse(text)
        .map_err(|error| invalid(format!("it is not valid JSON at position {}", error.offset)))?;
    let format = json
        .as_object()
        .and_then(|index| index.get("formatVersion"));
    if let Some(format) = format.and_then(Json::as_number)
        && to_integer(format).and_then(|format| u64::try_from(format).ok())
            != Some(PLUGIN_INDEX_FORMAT_VERSION)
    {
        let detail = format!("its format is {format}, not {PLUGIN_INDEX_FORMAT_VERSION}");
        return Err((RepositoryProblem::UnknownFormat, detail));
    }
    let file = PluginIndexFile::parse(json).map_err(|issues| invalid(first(&issues)))?;
    let mut skipped = Skipped::default();
    let mut ids = HashSet::new();
    let mut plugins = Vec::new();
    for (place, entry) in file.plugins.into_iter().enumerate() {
        let named = name_of(&entry, "id").unwrap_or_else(|| format!("plugin {}", place + 1));
        match PluginIndexEntry::parse(entry) {
            Err(issues) => skipped.note(&named, &first(&issues)),
            Ok(entry) if !ids.insert(entry.id.clone()) => {
                skipped.note(&named, "it is listed twice");
            }
            Ok(entry) => plugins.push(plugin(entry, allowed, &mut skipped)),
        }
    }
    Ok(PluginIndex {
        name: file.name,
        homepage: file.homepage,
        plugins,
        skipped: skipped.0,
    })
}

fn plugin(
    entry: PluginIndexEntry,
    allowed: &AllowedAddresses,
    skipped: &mut Skipped,
) -> IndexedPlugin {
    let mut numbers = HashSet::new();
    let mut versions = Vec::new();
    for (place, version) in entry.versions.into_iter().enumerate() {
        let number = name_of(&version, "version");
        let number = number.unwrap_or_else(|| format!("version {}", place + 1));
        let named = format!("{} {number}", entry.id);
        let read = IndexVersion::parse(version).map_err(|issues| first(&issues));
        let read = read.and_then(|version| {
            if let IndexVersion::OfferedIndexVersion(offered) = &version
                && !allowed.allows(&offered.package.url.to_string_lossy())
            {
                return Err("its package is not at an https: address".to_owned());
            }
            let number = SemanticVersion::parse(number_of(&version))
                .ok_or_else(|| "its version is not a semantic version".to_owned())?;
            if numbers.insert(number_of(&version).to_owned()) {
                Ok((number, version))
            } else {
                Err("it is listed twice".to_owned())
            }
        });
        match read {
            Ok(version) => versions.push(version),
            Err(why) => skipped.note(&named, &why),
        }
    }
    versions.sort_by(|(left, _), (right, _)| right.precedence(left));
    IndexedPlugin {
        id: entry.id,
        name: entry.name,
        description: entry.description,
        versions: versions.into_iter().map(|(_, version)| version).collect(),
    }
}

fn number_of(version: &IndexVersion) -> &str {
    match version {
        IndexVersion::WithdrawnIndexVersion(version) => &version.version,
        IndexVersion::OfferedIndexVersion(version) => &version.version,
    }
}

/// What a broken entry calls itself.
fn name_of(entry: &Json, field: &str) -> Option<String> {
    let name = entry.as_object()?.get(field)?.as_text()?;
    let name = name.to_string_lossy();
    (!name.is_empty()).then(|| name.chars().take(MAX_SKIPPED_CHARACTERS / 3).collect())
}

fn first(issues: &[Issue]) -> String {
    let issue = issues.first();
    issue.map_or_else(String::new, |issue| match issue.path.as_str() {
        "" => issue.message.clone(),
        path => format!("{path}: {}", issue.message),
    })
}

#[derive(Default)]
struct Skipped(Vec<WireText>);

impl Skipped {
    fn note(&mut self, entry: &str, why: &str) {
        if self.0.len() < MAX_SKIPPED {
            let text = format!("{entry}: {why}");
            let text: String = text.chars().take(MAX_SKIPPED_CHARACTERS).collect();
            self.0.push(text.as_str().into());
        }
    }
}

#[cfg(test)]
mod tests {
    use fdash_application::ports::RepositoryProblem;
    use fdash_contracts::{Contract as _, PluginIndex, Wire as _};

    use super::{number_of, read_index};
    use crate::repositories::address::AllowedAddresses;

    fn read(text: &str) -> Result<PluginIndex, RepositoryProblem> {
        read_index(text.as_bytes(), &AllowedAddresses::default()).map_err(|(problem, _)| problem)
    }

    fn version(number: &str, more: &str) -> String {
        let sha256 = "a".repeat(64);
        format!(
            r#"{{"version":"{number}","api":"^0.6.0"{more},"package":{{"url":"https://p.example/{number}","size":9,"sha256":"{sha256}"}}}}"#
        )
    }

    fn index(plugins: &str) -> String {
        format!(r#"{{"formatVersion":1,"name":"Test","later":true,"plugins":[{plugins}]}}"#)
    }

    fn plugin(id: &str, versions: &[String]) -> String {
        let versions = versions.join(",");
        format!(r#"{{"id":"{id}","name":"{id}","versions":[{versions}]}}"#)
    }

    fn skipped(index: &PluginIndex) -> Vec<String> {
        let texts = index.skipped.iter();
        texts
            .map(|text| text.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn reads_an_index_with_the_newest_version_first() {
        let withdrawn = r#"{"version":"1.9.0","withdrawn":"It lost files."}"#.to_owned();
        let versions = [
            withdrawn,
            version("1.10.0", r#","unknown":1"#),
            version("1.10.0-beta.1", ""),
            version("2.0.0", r#","requires":["frame.kv"]"#),
        ];
        let read = read(&index(&plugin("tidy", &versions))).unwrap();
        let numbers: Vec<_> = read.plugins[0].versions.iter().map(number_of).collect();
        assert_eq!(numbers, ["2.0.0", "1.10.0", "1.10.0-beta.1", "1.9.0"]);
        assert_eq!(skipped(&read), [""; 0]);
        assert_eq!(PluginIndex::parse(read.to_json()), Ok(read));
    }

    #[test]
    fn leaves_out_broken_entries_and_names_them() {
        let plain = version("1.4.0", "").replace("https:", "http:");
        let versions = [
            version("1.0.0", ""),
            version("1.0.0", ""),
            version("1.0", ""),
            version("1.3.0+7", ""),
            plain,
            "7".to_owned(),
        ];
        let plugins = [
            plugin("tidy", &versions),
            plugin("tidy", &[]),
            plugin("Not An Id", &[]),
            "null".to_owned(),
            plugin("other", &[version("1.0.0", "")]),
        ];
        let read = read(&index(&plugins.join(","))).unwrap();
        let ids: Vec<_> = read.plugins.iter().map(|plugin| &*plugin.id).collect();
        assert_eq!(ids, ["tidy", "other"]);
        assert_eq!(read.plugins[0].versions.len(), 1);
        let skipped = skipped(&read);
        let entries = [
            "tidy 1.0.0: it is listed twice",
            "tidy 1.0: ",
            "tidy 1.3.0+7: ",
            "tidy 1.4.0: its package is not at an https: address",
            "tidy version 6: ",
            "tidy: it is listed twice",
            "Not An Id: ",
            "plugin 4: ",
        ];
        assert_eq!(skipped.len(), entries.len(), "{skipped:?}");
        for (text, entry) in skipped.iter().zip(entries) {
            assert!(text.starts_with(entry), "{text}");
        }
        assert_eq!(PluginIndex::parse(read.to_json()), Ok(read));
    }

    #[test]
    fn says_what_is_wrong_with_the_whole_file() {
        for (text, problem) in [
            ("", RepositoryProblem::InvalidIndex),
            ("<html>", RepositoryProblem::InvalidIndex),
            ("[]", RepositoryProblem::InvalidIndex),
            (
                r#"{"name":"x","plugins":[]}"#,
                RepositoryProblem::InvalidIndex,
            ),
            (r#"{"formatVersion":1}"#, RepositoryProblem::InvalidIndex),
            (r#"{"formatVersion":2}"#, RepositoryProblem::UnknownFormat),
            (r#"{"formatVersion":1.5}"#, RepositoryProblem::UnknownFormat),
        ] {
            assert_eq!(read(text), Err(problem), "{text}");
        }
    }

    #[test]
    fn a_long_list_of_broken_entries_still_is_an_index() {
        let long = "x".repeat(5_000);
        let plugins = vec![plugin(&long, &[]); 150];
        let read = read(&index(&plugins.join(","))).unwrap();
        assert_eq!(read.skipped.len(), 100);
        assert_eq!(PluginIndex::parse(read.to_json()), Ok(read));
    }
}
