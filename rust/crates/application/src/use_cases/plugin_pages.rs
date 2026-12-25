//! The files of plugin pages, and the URLs by which a page reads a user's file.

use std::sync::Arc;

use fdash_domain::{DomainError, DomainErrorCode, EntryKind, UserId, UserIdentity, VfsPath};
use fdash_json::{Json, JsonObject, from_integer, to_integer};

use super::{ChooseRange, FileContent, ReadContent, UseCaseDeps};
use crate::ports::{AccessAction, PluginAsset, UrlSigner};

/// How long a capability URL for file content stays valid (brief 8.7: at most 3600 s; C-33).
pub const FILE_URL_SECONDS: u32 = 3600;

/// The format of the token, so a change refuses old ones.
const VERSION: f64 = 1.0;

/// A file URL for a plugin page: the token the client turns into a URL, and how long it lasts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileUrlGrant {
    pub token: String,
    pub expires_in_seconds: u32,
}

use_case! {
    /// A file of an enabled plugin's pages (brief 8.7, 14.1 item 6): only the plugin's current version,
    /// only below the folder of one of its pages or `assets/`, so its server code and manifest are
    /// never served. `NOT_FOUND` for anything else.
    ReadPluginAsset
}

impl ReadPluginAsset {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
        version: &str,
        file: &str,
    ) -> Result<PluginAsset, DomainError> {
        let deps = &self.deps;
        deps.check_plugin(identity, AccessAction::Read, plugin_id)
            .await?;
        let missing = || {
            DomainError::new(DomainErrorCode::NotFound, "No such plugin file")
                .with_details([("pluginId", plugin_id.into()), ("file", file.into())])
        };
        let pages = deps.plugins.pages(plugin_id).await.map_err(|_| missing())?;
        let segments: Vec<_> = file.split('/').map(str::to_owned).collect();
        let is_plain = |segment: &String| !matches!(segment.as_str(), "" | "." | "..");
        let is_below =
            |folder: &Vec<String>| folder.len() < segments.len() && segments.starts_with(folder);
        let is_page_file = pages.version == version
            && segments.iter().all(is_plain)
            && pages.folders.iter().any(is_below);
        if !is_page_file {
            return Err(missing());
        }
        deps.plugin_assets.read(&pages.location, &segments).await
    }
}

/// What a capability token carries.
struct Capability {
    path: VfsPath,
    /// The user it reads as.
    user_id: UserId,
    /// The plugin it was given to.
    plugin_id: String,
    expires_at: i64,
}

impl Capability {
    fn sign(&self, signer: &dyn UrlSigner) -> String {
        let payload: JsonObject = [
            ("v", Json::Number(VERSION)),
            ("p", self.path.to_string().into()),
            ("u", self.user_id.as_str().into()),
            ("g", self.plugin_id.as_str().into()),
            ("e", Json::Number(from_integer(self.expires_at))),
        ]
        .into_iter()
        .collect();
        signer.sign(&Json::Object(payload).to_text())
    }

    /// `None` for a token this server did not sign.
    fn read(signer: &dyn UrlSigner, token: &str) -> Option<Self> {
        let payload = Json::parse(&signer.verify(token)?).ok()?;
        let payload = payload.as_object()?;
        if payload.get("v") != Some(&Json::Number(VERSION)) {
            return None;
        }
        let text = |field| payload.get(field)?.as_text()?.as_str();
        Some(Self {
            path: VfsPath::parse_text(text("p")?).ok()?,
            user_id: UserId::parse(text("u")?).ok()?,
            plugin_id: text("g")?.to_owned(),
            expires_at: to_integer(payload.get("e")?.as_number()?)?,
        })
    }
}

use_case! {
    /// A capability for reading one file (brief 8.7 `file.url`, C-33): only for an enabled plugin whose
    /// manifest grants reading files, only for a file the caller may read. The token is signed
    /// (`UrlSigner`) and expires after [`FILE_URL_SECONDS`]; nothing is stored.
    CreateFileUrl
}

impl CreateFileUrl {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
        path: &VfsPath,
    ) -> Result<FileUrlGrant, DomainError> {
        let deps = &self.deps;
        deps.check_plugin(identity, AccessAction::Read, plugin_id)
            .await?;
        if !deps.plugins.pages(plugin_id).await?.reads_files {
            let message = format!("Plugin '{plugin_id}' may not read files");
            return Err(DomainError::new(DomainErrorCode::PermissionDenied, message)
                .with_details([("pluginId", plugin_id.into())]));
        }
        let provider = deps.readable_provider(identity, path).await?;
        let kind = provider.stat(path).await?.kind;
        if !matches!(kind, EntryKind::File | EntryKind::Symlink) {
            return Err(
                DomainError::new(DomainErrorCode::ValidationError, "Not a file")
                    .with_details([("path", path.to_string().into())]),
            );
        }
        let capability = Capability {
            path: path.clone(),
            user_id: identity.id.clone(),
            plugin_id: plugin_id.to_owned(),
            expires_at: deps.clock.now() + i64::from(FILE_URL_SECONDS) * 1000,
        };
        Ok(FileUrlGrant {
            token: capability.sign(&*deps.url_signer),
            expires_in_seconds: FILE_URL_SECONDS,
        })
    }
}

/// File content by capability (C-33): the token names the file, the user and the plugin. Refused with
/// `PERMISSION_DENIED` when the token is not ours, expired, or its plugin is no longer enabled or may no
/// longer read files; then read as that user (`ReadContent`, access checked again).
#[derive(Debug, Clone)]
pub struct ReadContentByCapability {
    deps: Arc<UseCaseDeps>,
    content: Arc<ReadContent>,
}

impl ReadContentByCapability {
    pub(super) fn new(deps: &Arc<UseCaseDeps>, content: &Arc<ReadContent>) -> Self {
        Self {
            deps: Arc::clone(deps),
            content: Arc::clone(content),
        }
    }

    pub async fn execute(
        &self,
        token: &str,
        range: ChooseRange<'_>,
    ) -> Result<FileContent, DomainError> {
        let deps = &self.deps;
        let denied = || {
            let message = "This file link is not valid (any more)";
            DomainError::new(DomainErrorCode::PermissionDenied, message)
        };
        let capability = Capability::read(&*deps.url_signer, token);
        let capability = capability.filter(|granted| granted.expires_at > deps.clock.now());
        let capability = capability.ok_or_else(denied)?;
        let pages = deps.plugins.pages(&capability.plugin_id).await;
        if !pages.is_ok_and(|pages| pages.reads_files) {
            return Err(denied());
        }
        let identity = identity_of(capability.user_id);
        let content = &self.content;
        content.execute(&identity, &capability.path, range).await
    }
}

/// The user a token acts as.
pub(super) fn identity_of(user_id: UserId) -> UserIdentity {
    UserIdentity {
        display_name: user_id.as_str().to_owned(),
        id: user_id,
    }
}
