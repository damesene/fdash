//! Counterpart of `parseCompactRoots` in `packages/adapters-node/src/config/load-config.ts`.

use fdash_contracts::RootConfig;

use super::load_config::ConfigError;

/// `media=/data/media:rw,backup=/data/backup:ro,nas=/data/nas:rw:windows`; the mode suffix is
/// optional (default `rw`), a final `:windows` declares Windows name rules (`windowsNames`, G45).
/// Suffixes are taken from the end only, so a Windows path keeps its drive colon
/// (`media=D:\Media:ro`); a path that itself ends in `:ro`, `:rw` or `:windows` needs a trailing
/// `:rw` or `:ro` of its own.
///
/// The roots are not checked yet: that is done with the whole configuration.
pub fn parse_compact_roots(text: &str) -> Result<Vec<RootConfig>, ConfigError> {
    let items = text.split(',').map(str::trim);
    items
        .filter(|item| !item.is_empty())
        .map(compact_root)
        .collect()
}

fn compact_root(item: &str) -> Result<RootConfig, ConfigError> {
    let entry = item.split_once('=').filter(|(id, _)| !id.is_empty());
    let Some((id, path)) = entry else {
        return Err(ConfigError(format!(
            "FDASH_ROOTS entry '{item}' must look like id=/path[:rw|:ro][:windows]"
        )));
    };
    let (path, windows_names) = without_suffix(path, ":windows");
    let (path, read_only) = without_suffix(path, ":ro");
    let path = if read_only {
        path
    } else {
        without_suffix(path, ":rw").0
    };
    Ok(RootConfig {
        id: id.to_owned(),
        path: path.into(),
        writable: !read_only,
        label: None,
        windows_names: windows_names.then_some(true),
    })
}

/// The text before `suffix`, and whether it had one.
fn without_suffix<'text>(text: &'text str, suffix: &str) -> (&'text str, bool) {
    let shorter = text.strip_suffix(suffix);
    (shorter.unwrap_or(text), shorter.is_some())
}

#[cfg(test)]
mod tests {
    use super::parse_compact_roots;

    /// Each root as `id path writable windows`.
    fn roots(text: &str) -> Vec<String> {
        let roots = parse_compact_roots(text).unwrap().into_iter();
        let shown = roots.map(|root| {
            let (path, windows) = (root.path.to_string_lossy(), root.windows_names.is_some());
            format!("{} {path} {} {windows}", root.id, root.writable)
        });
        shown.collect()
    }

    #[test]
    fn reads_windows_name_rules() {
        assert_eq!(
            roots("nas=/data/nas:rw:windows,ro=/data/ro:ro,plain=/p"),
            [
                "nas /data/nas true true",
                "ro /data/ro false false",
                "plain /p true false"
            ]
        );
    }

    #[test]
    fn keeps_colons_inside_paths_and_defaults_to_writable() {
        assert_eq!(
            roots("a=/mnt/x:y, b=/b:ro"),
            ["a /mnt/x:y true false", "b /b false false"]
        );
    }

    #[test]
    fn keeps_the_drive_colon_of_windows_paths_and_accepts_unc_paths() {
        assert_eq!(
            roots(r"media=D:\Media:ro,c=C:\,nas=\\server\share:rw:windows,x=E:\x"),
            [
                r"media D:\Media false false",
                r"c C:\ true false",
                r"nas \\server\share true true",
                r"x E:\x true false",
            ]
        );
    }

    #[test]
    fn rejects_entries_without_an_id() {
        assert!(parse_compact_roots("/data/media").is_err());
        assert!(parse_compact_roots("=/data/media").is_err());
    }
}
