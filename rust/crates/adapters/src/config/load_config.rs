//! Counterpart of `packages/adapters-node/src/config/load-config.ts`.

use std::error::Error;
use std::fmt;
use std::path::Path;

use fdash_application::{InstanceConfig, JobsConfig, PlansConfig, PluginsConfig, UploadsConfig};
use fdash_contracts::{CONFIG_VERSION, Contract, FdashConfig, RootConfig, Wire, parse_with};
use fdash_json::{Json, JsonObject, from_integer, to_integer};

use super::parse_compact_roots;
use super::yaml::parse_yaml;
use crate::system::error_code;

/// Why configuration could not be loaded. The text is meant for the operator, verbatim.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConfigError(pub String);

impl fmt::Display for ConfigError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl Error for ConfigError {}

/// Whose path rules decide whether a root's path is absolute (tests use another OS's).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PathRules {
    Posix,
    Windows,
}

impl PathRules {
    /// Those of the OS this runs on.
    pub const NATIVE: Self = if cfg!(windows) {
        Self::Windows
    } else {
        Self::Posix
    };

    /// As `path.posix.isAbsolute` and `path.win32.isAbsolute` decide it.
    fn is_absolute(self, path: &str) -> bool {
        let is_separator = |byte: &u8| match self {
            Self::Posix => *byte == b'/',
            Self::Windows => matches!(byte, b'/' | b'\\'),
        };
        match path.as_bytes() {
            [first, ..] if is_separator(first) => true,
            [drive, b':', third, ..] => {
                self == Self::Windows && drive.is_ascii_alphabetic() && is_separator(third)
            }
            _ => false,
        }
    }
}

pub struct ConfigSource<'source> {
    /// Path of `fdash.yaml`. A missing file is allowed when the environment provides the roots.
    pub file: &'source Path,
    /// The value of an environment variable.
    pub env: &'source dyn Fn(&str) -> Option<String>,
    pub path_rules: PathRules,
}

impl fmt::Debug for ConfigSource<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut shown = formatter.debug_struct("ConfigSource");
        shown.field("file", &self.file).finish_non_exhaustive()
    }
}

/// Loads `fdash.yaml`, applies the environment overrides of brief section 13 and validates the
/// result. An operator's mistake is an error whose message names the file and the problem. It blocks:
/// it runs once, before the server serves anything.
pub fn load_config(source: &ConfigSource<'_>) -> Result<FdashConfig, ConfigError> {
    let file = source.file.display();
    let raw = with_environment(read_yaml(source.file)?, source.env)?;
    let raw = migrate(raw, source.file)?;
    let invalid = |problems: &str| {
        let message = format!("Invalid configuration ({file} and FDASH_* variables):\n{problems}");
        ConfigError(message)
    };
    let config: FdashConfig =
        parse_with(FdashConfig::SCHEMA, Json::Object(raw)).map_err(|issues| {
            let problems = issues.iter().map(|issue| {
                let path = match issue.path.as_str() {
                    "" => "(root)",
                    path => path,
                };
                format!("  - {path}: {}", issue.message)
            });
            invalid(&problems.collect::<Vec<_>>().join("\n"))
        })?;
    if let Some(id) = duplicate_id(&config.roots) {
        return Err(ConfigError(format!(
            "Invalid configuration ({file}):\n  - roots: Duplicate root id '{id}'"
        )));
    }
    // A relative root would depend on the folder the process was started from.
    let is_relative = |root: &&RootConfig| {
        let path = root.path.to_string_lossy();
        !source.path_rules.is_absolute(&path)
    };
    if let Some(root) = config.roots.iter().find(is_relative) {
        let (path, id) = (root.path.to_string_lossy(), &root.id);
        return Err(invalid(&format!(
            "  - roots: The path '{path}' of root '{id}' must be absolute"
        )));
    }
    Ok(config)
}

fn duplicate_id(roots: &[RootConfig]) -> Option<&str> {
    let mut seen = Vec::new();
    let mut ids = roots.iter().map(|root| root.id.as_str());
    ids.find(|id| {
        let is_known = seen.contains(id);
        seen.push(*id);
        is_known
    })
}

/// Brings older `fdash.yaml` formats to [`CONFIG_VERSION`]. A file without `version` predates
/// versioning and has the same shape as version 1. A newer version than this build knows is an
/// error (the operator downgraded), never guessed.
fn migrate(raw: JsonObject, file: &Path) -> Result<JsonObject, ConfigError> {
    let current = Json::Number(from_integer(CONFIG_VERSION.try_into().unwrap_or(i64::MAX)));
    match raw.get("version") {
        None | Some(Json::Null) => Ok(with(raw, "version", current)),
        Some(version) if *version == current => Ok(raw),
        Some(version) => Err(ConfigError(format!(
            "{} has version {}; this fdash build reads version {CONFIG_VERSION} and older",
            file.display(),
            version.to_text()
        ))),
    }
}

fn with(object: JsonObject, name: &str, value: Json) -> JsonObject {
    object.into_iter().chain([(name.into(), value)]).collect()
}

fn read_yaml(path: &Path) -> Result<JsonObject, ConfigError> {
    let file = path.display();
    #[expect(
        clippy::disallowed_methods,
        reason = "the operator's file, read once before the server serves anything"
    )]
    let text = match std::fs::read(path) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(JsonObject::default());
        }
        Err(error) => {
            let code = error_code(&error);
            return Err(ConfigError(format!("Cannot read {file}: {code}")));
        }
    };
    let value = parse_yaml(&text)
        .map_err(|problem| ConfigError(format!("{file} is not valid YAML: {problem}")))?;
    match value {
        Json::Null => Ok(JsonObject::default()),
        Json::Object(object) => Ok(object),
        _ => Err(ConfigError(format!(
            "{file} must contain a mapping at the top level"
        ))),
    }
}

fn with_environment(
    raw: JsonObject,
    env: &dyn Fn(&str) -> Option<String>,
) -> Result<JsonObject, ConfigError> {
    let server = raw.get("server").and_then(Json::as_object).cloned();
    let mut server = server.unwrap_or_default();
    if let Some(host) = env("FDASH_HOST") {
        server = with(server, "host", host.into());
    }
    if let Some(port) = env("FDASH_PORT") {
        let number = whole_number(&port)
            .ok_or_else(|| ConfigError(format!("FDASH_PORT must be an integer, got '{port}'")))?;
        server = with(server, "port", Json::Number(from_integer(number)));
    }
    if let Some(url) = env("FDASH_PUBLIC_URL") {
        server = with(server, "publicUrl", url.into());
    }
    if let Some(level) = env("FDASH_LOG_LEVEL") {
        server = with(server, "logLevel", level.into());
    }
    let mut result = raw;
    if !server.is_empty() {
        result = with(result, "server", Json::Object(server));
    }
    if let Some(roots) = env("FDASH_ROOTS") {
        let roots = parse_compact_roots(&roots)?;
        result = with(result, "roots", roots.to_json());
    }
    Ok(result)
}

/// The whole number a variable holds. An empty one is 0, as for JavaScript's `Number`, which the
/// check of the port then refuses.
fn whole_number(text: &str) -> Option<i64> {
    let text = text.trim();
    if text.is_empty() {
        return Some(0);
    }
    let is_number = !text.contains(|part: char| part.is_alphabetic() && !matches!(part, 'e' | 'E'));
    let number = text.parse().ok().filter(|_| is_number);
    number.and_then(to_integer)
}

/// The part of the configuration the core sees (no transport settings, no OS paths).
pub fn to_instance_config(config: &FdashConfig) -> InstanceConfig {
    let (jobs, plans) = (&config.jobs, &config.plans);
    InstanceConfig {
        jobs: JobsConfig {
            max_concurrent: count(jobs.max_concurrent),
            max_concurrent_per_root: count(jobs.max_concurrent_per_root),
            fast_lane_slots: count(jobs.fast_lane_slots),
            retention_days: small(jobs.retention_days),
            draft_expiry_hours: small(jobs.draft_expiry_hours),
            cancel_grace_seconds: small(jobs.cancel_grace_seconds),
            heartbeat_timeout_seconds: small(jobs.heartbeat_timeout_seconds),
            verify_cross_device_move_with_checksum: jobs.verify_cross_device_move_with_checksum,
            max_write_file_bytes: plans.max_write_file_kilobytes * 1024,
            // The contracts have no setting for `synchronous_file_calls` yet.
            ..JobsConfig::default()
        },
        plans: PlansConfig {
            ttl_minutes: small(plans.ttl_minutes),
            max_per_user: count(plans.max_per_user),
            max_total_megabytes: small(plans.max_total_megabytes),
        },
        uploads: UploadsConfig {
            max_file_megabytes: small(config.uploads.max_file_megabytes),
        },
        plugins: PluginsConfig {
            idle_shutdown_minutes: small(config.plugins.idle_shutdown_minutes),
            call_timeout_seconds: small(config.plugins.call_timeout_seconds),
        },
    }
}

/// A limit of the configuration; one beyond the type is the largest.
fn count(value: u64) -> usize {
    usize::try_from(value).unwrap_or(usize::MAX)
}

fn small(value: u64) -> u32 {
    u32::try_from(value).unwrap_or(u32::MAX)
}
