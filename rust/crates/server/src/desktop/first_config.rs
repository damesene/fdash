//! Counterpart of `apps/desktop/src/core/desktop-config.ts`: the desktop app's `fdash.yaml` on its first
//! start.

use std::fs::{OpenOptions, create_dir_all};
use std::io::{self, ErrorKind, Write as _};
use std::path::Path;

use fdash_json::Json;

/// Writes the file when there is none: the server's format, with the user's home folder as the one root
/// (the drives are roots without it, ADR-0044).
/// The user adds roots in this file, as on the server; one that exists is never touched. It blocks:
/// startup code.
#[expect(
    clippy::disallowed_methods,
    reason = "startup code, before anything is served"
)]
pub(super) fn ensure_config(file: &Path, home: &str) -> io::Result<()> {
    if let Some(folder) = file.parent() {
        create_dir_all(folder)?;
    }
    match OpenOptions::new().write(true).create_new(true).open(file) {
        Ok(mut created) => created.write_all(config_text(home, cfg!(windows)).as_bytes()),
        Err(error) if error.kind() == ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(error),
    }
}

/// The home folder is a JSON string, which is also a double-quoted scalar of YAML: backslashes, quotes and
/// any other character of a Windows path survive (W9). The example is in the platform's own path form; on
/// Windows it says how to write backslashes.
fn config_text(home: &str, windows: bool) -> String {
    let example = if windows { r"'D:\Media'" } else { "/mnt/media" };
    let drives = if windows {
        "every drive, C:\\ as the root c"
    } else {
        "the whole file system as the root filesystem"
    };
    let hint = if windows {
        "# Write Windows paths in single quotes ('D:\\Media') or with forward slashes (D:/Media).\n"
    } else {
        ""
    };
    let home = Json::from(home).to_text();
    format!(
        "# fdash desktop configuration: the same format as the server's fdash.yaml (see the README).\n\
         # Roots are the folders fdash shows. The first one is your home folder; add more like this:\n\
         #   - id: media\n\
         #     path: {example}\n\
         #     writable: false\n\
         {hint}\
         # fdash also shows {drives}. A root with the same path takes its place, for\n\
         # example to make it read-only. A folder with writable: false can still be changed through its\n\
         # drive, unless the drive is read-only too. To see only the roots listed here, add:\n\
         #   desktop:\n\
         #     drives: false\n\
         # Changes take effect after a restart of the app.\n\
         version: 1\n\
         roots:\n  - id: home\n    path: {home}\n"
    )
}

#[cfg(test)]
#[expect(clippy::disallowed_methods, reason = "tests read and write files")]
mod tests {
    use std::fs;

    use super::{config_text, ensure_config};

    fn home_path(text: &str) -> String {
        let line = text
            .lines()
            .find_map(|line| line.strip_prefix("    path: "));
        let home = fdash_json::Json::parse(line.unwrap()).unwrap();
        home.as_text().unwrap().to_string_lossy().into_owned()
    }

    #[test]
    fn keeps_a_windows_home_folder_exactly_backslashes_and_quotes_included() {
        let home = r#"C:\Users\Jürgen "J" O'Brien"#;
        let text = config_text(home, true);
        assert_eq!(home_path(&text), home);
        assert!(text.contains(r"#     path: 'D:\Media'"), "{text}");
        assert!(text.contains("single quotes"), "{text}");
        assert!(text.contains(r"every drive, C:\ as the root c."), "{text}");
    }

    #[test]
    fn shows_a_posix_example_elsewhere() {
        let text = config_text("/home/ann", false);
        assert_eq!(home_path(&text), "/home/ann");
        assert!(text.contains("#     path: /mnt/media\n"), "{text}");
        assert!(!text.contains("single quotes"), "{text}");
    }

    #[test]
    fn writes_the_file_once_and_never_replaces_it() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("core").join("fdash.yaml");
        ensure_config(&file, "/home/ann").unwrap();
        let written = fs::read_to_string(&file).unwrap();
        assert_eq!(written, config_text("/home/ann", cfg!(windows)));
        fs::write(&file, "edited\n").unwrap();
        ensure_config(&file, "/home/ann").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "edited\n");
    }
}
