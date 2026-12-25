//! What is remembered of an uploaded package until the owner confirms it.

#![expect(
    clippy::disallowed_methods,
    reason = "runs on a thread for file work (`run_blocking`)"
)]

use std::fs;
use std::path::{Path, PathBuf};

use fdash_domain::{DomainError, PluginId};
use fdash_json::{Json, WireText, from_integer, to_integer};

use super::error::storing_failed;
use super::staging::remove_all;
use crate::server::StateFile;

/// What `.staging/<token>/staged.json` remembers until the owner confirms.
pub(super) struct StagedRecord {
    pub(super) id: PluginId,
    pub(super) version: String,
    /// The folder of the package, below the folder of the token.
    pub(super) root: Vec<String>,
    pub(super) expires_at: i64,
    /// Where it was downloaded from; absent for an upload.
    pub(super) repository: Option<String>,
}

impl StagedRecord {
    /// The folder and the record of the package with this token, while the owner may still confirm it.
    pub(super) fn find(staging_dir: &Path, token: &str, now: i64) -> Option<(PathBuf, Self)> {
        if !is_token(token) {
            return None;
        }
        let folder = staging_dir.join(token);
        let record = Self::read(&folder)?;
        (record.expires_at >= now).then_some((folder, record))
    }

    pub(super) fn read(folder: &Path) -> Option<Self> {
        let record = StateFile::new(folder.join("staged.json")).read().ok()??;
        let record = record.as_object()?;
        let text = |json: &Json| {
            let text = json.as_text()?.as_str()?;
            (!text.is_empty()).then(|| text.to_owned())
        };
        let Json::List(root) = record.get("root")? else {
            return None;
        };
        Some(Self {
            id: PluginId::parse(&text(record.get("pluginId")?)?).ok()?,
            version: text(record.get("version")?)?,
            root: root.iter().map(text).collect::<Option<_>>()?,
            expires_at: to_integer(record.get("expiresAt")?.as_number()?)?,
            repository: record.get("repository").and_then(text),
        })
    }

    pub(super) fn write(&self, folder: &Path) -> Result<(), DomainError> {
        let root = self.root.iter().map(|name| name.as_str().into()).collect();
        let repository = self.repository.as_deref();
        let repository = repository.map(|from| ("repository".into(), from.into()));
        let record = [
            (WireText::from("pluginId"), self.id.as_str().into()),
            ("version".into(), self.version.as_str().into()),
            ("root".into(), Json::List(root)),
            (
                "expiresAt".into(),
                Json::Number(from_integer(self.expires_at)),
            ),
        ];
        StateFile::new(folder.join("staged.json"))
            .write(&Json::Object(
                record.into_iter().chain(repository).collect(),
            ))
            .map_err(|reason| storing_failed("The package could not be stored", reason))
    }
}

/// Removes the packages nobody confirmed in time. A folder without a record is an upload in progress, or
/// one that failed.
pub(super) fn discard_expired(staging_dir: &Path, now: i64) {
    let entries = fs::read_dir(staging_dir);
    for entry in entries.into_iter().flatten().flatten() {
        let folder = entry.path();
        if StagedRecord::read(&folder).is_some_and(|record| record.expires_at < now) {
            // One that stays is swept again, and never committed.
            drop(remove_all(&folder));
        }
    }
}

/// `^[A-Za-z0-9_-]{16,64}$`: a token names a folder.
fn is_token(token: &str) -> bool {
    let is_allowed = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-');
    (16..=64).contains(&token.len()) && token.bytes().all(is_allowed)
}
