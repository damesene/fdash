//! The tokens by which a plugin page reads one file.

use fdash_domain::{DomainError, DomainErrorCode, EntryKind, UserId, UserIdentity, VfsPath};
use fdash_json::{Json, JsonObject, from_integer, to_integer};

use super::UseCaseDeps;
use crate::ports::{AccessAction, UrlSigner};

/// How long a capability URL for a file stays valid (brief 8.7: at most 3600 s; C-33).
pub const FILE_URL_SECONDS: u32 = 3600;

/// The format of the token, so a change refuses old ones.
const VERSION: f64 = 1.0;

/// A file URL for a plugin page: the token the client turns into a URL, and how long it lasts.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileUrlGrant {
    pub token: String,
    pub expires_in_seconds: u32,
}

/// What a token is for. None does the work of another.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum CapabilityKind {
    /// Reads the bytes of the file.
    Content,
    /// Searches its text and counts its lines (ADR-0051).
    Text,
}

impl CapabilityKind {
    /// How the token names it.
    fn mark(self) -> Option<Json> {
        match self {
            Self::Content => None,
            Self::Text => Some("text".into()),
        }
    }
}

/// What a capability token carries.
pub(super) struct FileCapability {
    pub(super) path: VfsPath,
    /// The user it reads as.
    user_id: UserId,
    /// The plugin it was given to.
    pub(super) plugin_id: String,
    expires_at: i64,
}

impl FileCapability {
    /// A token for `path`: only for an enabled plugin whose manifest grants reading files, only for a file the caller
    /// may read. It is signed (`UrlSigner`) and expires after [`FILE_URL_SECONDS`]; nothing is stored.
    pub(super) async fn grant(
        deps: &UseCaseDeps,
        identity: &UserIdentity,
        plugin_id: &str,
        path: &VfsPath,
        kind: CapabilityKind,
    ) -> Result<FileUrlGrant, DomainError> {
        deps.check_plugin(identity, AccessAction::Read, plugin_id)
            .await?;
        if !deps.plugins.pages(plugin_id).await?.reads_files {
            let message = format!("Plugin '{plugin_id}' may not read files");
            return Err(DomainError::new(DomainErrorCode::PermissionDenied, message)
                .with_details([("pluginId", plugin_id.into())]));
        }
        let provider = deps.readable_provider(identity, path).await?;
        let found = provider.stat(path).await?.kind;
        if !matches!(found, EntryKind::File | EntryKind::Symlink) {
            return Err(
                DomainError::new(DomainErrorCode::ValidationError, "Not a file")
                    .with_details([("path", path.to_string().into())]),
            );
        }
        let capability = Self {
            path: path.clone(),
            user_id: identity.id.clone(),
            plugin_id: plugin_id.to_owned(),
            expires_at: deps.clock.now() + i64::from(FILE_URL_SECONDS) * 1000,
        };
        Ok(FileUrlGrant {
            token: capability.sign(&*deps.url_signer, kind),
            expires_in_seconds: FILE_URL_SECONDS,
        })
    }

    /// What `token` grants. Refused with `PERMISSION_DENIED` when it is not ours, of another kind or expired, or when
    /// its plugin is no longer enabled or may no longer read files.
    pub(super) async fn check(
        deps: &UseCaseDeps,
        token: &str,
        kind: CapabilityKind,
    ) -> Result<Self, DomainError> {
        let capability = Self::read(&*deps.url_signer, token, kind);
        let capability = capability.filter(|granted| granted.expires_at > deps.clock.now());
        let capability = capability.ok_or_else(denied)?;
        check_reader(deps, &capability.plugin_id).await?;
        Ok(capability)
    }

    /// The user the token acts as.
    pub(super) fn identity(&self) -> UserIdentity {
        identity_of(self.user_id.clone())
    }

    fn sign(&self, signer: &dyn UrlSigner, kind: CapabilityKind) -> String {
        let payload = [
            ("v", Json::Number(VERSION)),
            ("p", self.path.to_string().into()),
            ("u", self.user_id.as_str().into()),
            ("g", self.plugin_id.as_str().into()),
            ("e", Json::Number(from_integer(self.expires_at))),
        ];
        let kind = kind.mark().map(|mark| ("k", mark));
        let payload: JsonObject = payload.into_iter().chain(kind).collect();
        signer.sign(&Json::Object(payload).to_text())
    }

    /// `None` for a token this server did not sign, or not for this.
    fn read(signer: &dyn UrlSigner, token: &str, kind: CapabilityKind) -> Option<Self> {
        let payload = Json::parse(&signer.verify(token)?).ok()?;
        let payload = payload.as_object()?;
        let is_of_kind = payload.get("k") == kind.mark().as_ref();
        if payload.get("v") != Some(&Json::Number(VERSION)) || !is_of_kind {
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

/// Whether the plugin of a token is still enabled and may still read files.
pub(super) async fn check_reader(deps: &UseCaseDeps, plugin_id: &str) -> Result<(), DomainError> {
    let pages = deps.plugins.pages(plugin_id).await;
    let reads = pages.is_ok_and(|pages| pages.reads_files);
    if reads { Ok(()) } else { Err(denied()) }
}

fn denied() -> DomainError {
    let message = "This file link is not valid (any more)";
    DomainError::new(DomainErrorCode::PermissionDenied, message)
}

/// The user a token acts as.
pub(super) fn identity_of(user_id: UserId) -> UserIdentity {
    UserIdentity {
        display_name: user_id.as_str().to_owned(),
        id: user_id,
    }
}
