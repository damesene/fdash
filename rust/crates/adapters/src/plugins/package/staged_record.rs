//! Counterpart of `StagedRecordSchema` in
//! `packages/adapters-node/src/plugins/package/fs-plugin-package-manager.ts`.

use std::path::Path;

use fdash_domain::{DomainError, PluginId};
use fdash_json::{Json, WireText, from_integer, to_integer};

use super::error::storing_failed;
use crate::server::StateFile;

/// What `.staging/<token>/staged.json` remembers until the owner confirms.
pub(super) struct StagedRecord {
    pub(super) id: PluginId,
    pub(super) version: String,
    /// The folder of the package, below the folder of the token.
    pub(super) root: Vec<String>,
    pub(super) expires_at: i64,
}

impl StagedRecord {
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
        })
    }

    pub(super) fn write(&self, folder: &Path) -> Result<(), DomainError> {
        let root = self.root.iter().map(|name| name.as_str().into()).collect();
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
            .write(&Json::Object(record.into_iter().collect()))
            .map_err(|reason| storing_failed("The package could not be stored", reason))
    }
}
