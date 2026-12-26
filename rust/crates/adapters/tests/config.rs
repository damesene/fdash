//! The configuration: the file, its defaults and the variables that override it.

#![expect(
    clippy::disallowed_methods,
    clippy::unwrap_used,
    reason = "a test prepares files and ends where its setup is wrong"
)]

use std::path::PathBuf;

use fdash_adapters::config::{
    ConfigSource, PathRules, load_config, to_instance_config, unread_yaml,
};
use fdash_application::InstanceConfig;
use fdash_contracts::{FdashConfig, Wire};
use tempfile::TempDir;

const MEDIA: &str = "[[roots]]\nid = 'media'\npath = '/data/media'\n";

struct Setup {
    folder: TempDir,
}

impl Setup {
    fn new() -> Self {
        Self {
            folder: tempfile::tempdir().unwrap(),
        }
    }

    fn with_file(content: &str) -> Self {
        let test = Self::new();
        test.write(content);
        test
    }

    fn file(&self) -> PathBuf {
        self.folder.path().join("fdash.toml")
    }

    fn write(&self, text: &str) {
        std::fs::write(self.file(), text).unwrap();
    }

    /// The configuration, or the message for the operator.
    fn load_as(&self, env: &[(&str, &str)], path_rules: PathRules) -> Result<FdashConfig, String> {
        let env = |name: &str| {
            let found = env.iter().find(|(known, _)| *known == name);
            found.map(|(_, value)| (*value).to_owned())
        };
        let source = ConfigSource {
            file: &self.file(),
            env: &env,
            path_rules,
        };
        load_config(&source).map_err(|error| error.to_string())
    }

    fn load(&self, env: &[(&str, &str)]) -> Result<FdashConfig, String> {
        self.load_as(env, PathRules::NATIVE)
    }
}

fn roots(config: &FdashConfig) -> String {
    config.roots.to_json_text()
}

#[test]
fn it_reads_the_file_and_fills_defaults() {
    let config = Setup::with_file(MEDIA).load(&[]).unwrap();
    let expected = r#"[{"id":"media","path":"/data/media","writable":true}]"#;
    assert_eq!(roots(&config), expected);
    let server = r#"{"host":"127.0.0.1","port":8080,"publicUrl":null,"logLevel":"info"}"#;
    assert_eq!(config.server.to_json_text(), server);
}

#[test]
fn a_file_without_a_version_is_version_1_and_a_newer_one_is_refused() {
    let test = Setup::with_file(MEDIA);
    let legacy = test.load(&[]).unwrap();
    test.write(&format!("version = 1\n{MEDIA}"));
    assert_eq!(test.load(&[]), Ok(legacy));
    test.write(&format!("version = 2\n{MEDIA}"));
    let newer = test.load(&[]).unwrap_err();
    let expected = "has version 2; this fdash build reads version 1 and older";
    assert!(newer.ends_with(expected), "{newer}");
}

#[test]
fn duplicate_root_ids_are_refused() {
    let test =
        Setup::with_file("[[roots]]\nid = 'a'\npath = '/a'\n[[roots]]\nid = 'a'\npath = '/b'\n");
    let message = test.load(&[]).unwrap_err();
    assert!(message.contains("Duplicate root id 'a'"), "{message}");
}

#[test]
fn environment_variables_override_single_keys() {
    let test = Setup::with_file(&format!("[server]\nport = 9000\n{MEDIA}"));
    let env = [
        ("FDASH_HOST", "0.0.0.0"),
        ("FDASH_PORT", "8081"),
        ("FDASH_PUBLIC_URL", "https://files.example.org"),
        ("FDASH_LOG_LEVEL", "debug"),
    ];
    let expected = concat!(
        r#"{"host":"0.0.0.0","port":8081,"#,
        r#""publicUrl":"https://files.example.org","logLevel":"debug"}"#
    );
    let server = |env: &[(&str, &str)]| test.load(env).unwrap().server;
    assert_eq!(server(&env).to_json_text(), expected);
    assert_eq!(server(&[]).port, 9000);
}

#[test]
fn a_file_is_not_needed_when_the_environment_gives_the_roots() {
    let env = [("FDASH_ROOTS", "media=/data/media:rw,backup=/data/backup:ro")];
    let expected = concat!(
        r#"[{"id":"media","path":"/data/media","writable":true},"#,
        r#"{"id":"backup","path":"/data/backup","writable":false}]"#
    );
    assert_eq!(roots(&Setup::new().load(&env).unwrap()), expected);
}

#[test]
fn an_invalid_configuration_names_the_file_and_every_problem() {
    let test = Setup::with_file("srever = {}\n[[roots]]\nid = 'Media'\npath = '/m'\n");
    let message = test.load(&[]).unwrap_err();
    let file = test.file().display().to_string();
    for part in [file.as_str(), "roots.0.id", "srever"] {
        assert!(message.contains(part), "{message}");
    }
}

#[test]
fn broken_toml_is_refused_with_the_file_and_the_place() {
    let test = Setup::with_file("version = 1\nroots = [unclosed\n");
    let message = test.load(&[]).unwrap_err();
    let expected = format!("{} is not valid TOML: ", test.file().display());
    assert!(message.starts_with(&expected), "{message}");
    assert!(message.contains("at line 2 column"), "{message}");
}

/// `"\\nas\films"` is valid TOML with a form feed in it.
#[test]
fn a_control_character_in_a_windows_path_is_told_about_single_quotes() {
    for path in [r"\\nas\films", r"C:\temp"] {
        let test = Setup::with_file(&format!("[[roots]]\nid = 'm'\npath = \"{path}\"\n"));
        let message = test.load_as(&[], PathRules::Windows).unwrap_err();
        assert!(message.contains("root 'm'"), "{message}");
        assert!(message.contains("in single quotes"), "{message}");
    }
    let test = Setup::with_file("[[roots]]\nid = 'm'\npath = \"/odd\\tname\"\n");
    assert!(test.load_as(&[], PathRules::Posix).is_ok());
}

#[test]
fn an_old_yaml_file_is_named_only_while_there_is_no_toml() {
    let test = Setup::new();
    assert_eq!(unread_yaml(&test.file()), None);
    let old = test.folder.path().join("fdash.yaml");
    std::fs::write(&old, "roots: []\n").unwrap();
    let (shown, file) = (old.display(), test.file());
    let expected = format!(
        "{shown} is not read any more: write its values into {}",
        file.display()
    );
    assert_eq!(unread_yaml(&file).as_deref(), Some(expected.as_str()));
    let message = test.load(&[]).unwrap_err();
    assert!(message.contains("  - roots: "), "{message}");
    assert!(message.ends_with(&expected), "{message}");
    assert!(test.load(&[("FDASH_ROOTS", "m=/m")]).is_ok());
    test.write(MEDIA);
    assert_eq!(unread_yaml(&file), None);
}

#[test]
fn a_port_that_is_no_whole_number_is_refused() {
    for port in ["eighty", "80.5", "inf"] {
        let env = [("FDASH_ROOTS", "m=/m"), ("FDASH_PORT", port)];
        let message = Setup::new().load(&env).unwrap_err();
        let expected = format!("FDASH_PORT must be an integer, got '{port}'");
        assert_eq!(message, expected);
    }
}

#[test]
fn roots_are_required_from_somewhere() {
    let message = Setup::new().load(&[]).unwrap_err();
    assert!(message.contains("roots"), "{message}");
}

#[test]
fn a_relative_root_path_is_refused_by_the_rules_of_the_platform() {
    let test = Setup::with_file("[[roots]]\nid = 'media'\npath = \"C:\\\\data\"\n");
    let windows = test.load_as(&[], PathRules::Windows).unwrap();
    assert!(roots(&windows).contains(r#""C:\\data""#));
    let posix = test.load_as(&[], PathRules::Posix).unwrap_err();
    let expected = r"The path 'C:\data' of root 'media' must be absolute";
    assert!(posix.contains(expected), "{posix}");
    test.write("[[roots]]\nid = 'media'\npath = 'data/media'\n");
    for rules in [PathRules::Windows, PathRules::Posix] {
        let message = test.load_as(&[], rules).unwrap_err();
        assert!(message.contains("must be absolute"), "{message}");
    }
    test.write(r"roots = [{ id = 'media', path = '\\server\share\media' }]");
    assert!(test.load_as(&[], PathRules::Windows).is_ok());
}

#[test]
fn the_core_sees_the_limit_of_written_files_in_bytes() {
    let config = Setup::new().load(&[("FDASH_ROOTS", "m=/m")]).unwrap();
    let instance = to_instance_config(&config);
    assert_eq!(instance.jobs.max_write_file_bytes, 1024 * 1024);
    assert_eq!(instance, InstanceConfig::default());
}

#[test]
fn the_core_hears_that_file_calls_must_not_block() {
    let test = Setup::with_file("roots = []\n[jobs]\nsynchronousFileCalls = false\n");
    let config = test.load(&[("FDASH_ROOTS", "m=/m")]).unwrap();
    assert!(!to_instance_config(&config).jobs.synchronous_file_calls);
}
