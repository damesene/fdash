//! What a pending plugin change keeps in files beside its package.

use std::path::Path;

use fdash_json::{Json, WireText};

use crate::server::StateFile;

/// What `source.json` says of the package beside it.
#[derive(Debug, Default)]
pub(super) struct PendingSource {
    /// The repository it came from; absent for an upload.
    pub(super) repository: Option<String>,
    pub(super) keep_data: bool,
}

impl PendingSource {
    /// Without the file it was staged by an fdash that knew only uploads.
    pub(super) fn read(folder: &Path) -> Option<Self> {
        let Some(source) = StateFile::new(folder.join("source.json")).read().ok()? else {
            return Some(Self::default());
        };
        let source = source.as_object()?;
        let repository = match source.get("repository") {
            Some(from) => Some(from.as_text()?.as_str()?.to_owned()),
            None => None,
        };
        Some(Self {
            repository,
            keep_data: source.get("keepData") == Some(&Json::Bool(true)),
        })
    }

    pub(super) fn write(&self, folder: &Path) -> Result<(), &'static str> {
        let repository = self.repository.as_deref();
        let repository = repository.map(|from| (WireText::from("repository"), from.into()));
        let keep_data = ("keepData".into(), Json::Bool(self.keep_data));
        let source = repository.into_iter().chain([keep_data]).collect();
        StateFile::new(folder.join("source.json")).write(&Json::Object(source))
    }
}

/// `moving.json`, written before the package moves into place. With it and without `package/` the package is there
/// and the rest of the change is not done: where the plugin came from is not noted yet, or the data of the one before
/// is still there.
#[derive(Debug)]
pub(super) struct MovingPackage {
    pub(super) version: String,
    /// It takes the place of an installed version, which may have moved aside already.
    pub(super) is_upgrade: bool,
}

impl MovingPackage {
    pub(super) const FILE: &str = "moving.json";

    pub(super) fn read(folder: &Path) -> Option<Self> {
        let moving = StateFile::new(folder.join(Self::FILE)).read().ok()??;
        let moving = moving.as_object()?;
        Some(Self {
            version: moving.get("version")?.as_text()?.as_str()?.to_owned(),
            is_upgrade: moving.get("upgrade") == Some(&Json::Bool(true)),
        })
    }

    pub(super) fn write(&self, folder: &Path) -> Result<(), &'static str> {
        let moving = [
            (WireText::from("version"), self.version.as_str().into()),
            ("upgrade".into(), Json::Bool(self.is_upgrade)),
        ];
        StateFile::new(folder.join(Self::FILE)).write(&Json::Object(moving.into_iter().collect()))
    }
}
