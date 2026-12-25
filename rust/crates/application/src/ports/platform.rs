//! Port: what the host system offers besides files (desktop app).

use std::fmt;

use async_trait::async_trait;
use fdash_domain::{DomainError, VfsPath, text_enum};

text_enum! {
    PlatformHost {
        Server = "server",
        Desktop = "desktop",
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PlatformCapabilities {
    pub open_with_system: bool,
    pub reveal_in_os: bool,
}

/// Native integrations of the host (desktop app). The server implementation supports none of them;
/// the UI hides the corresponding commands through `when` clauses.
///
/// Errors: `UNSUPPORTED` when the capability is false.
#[async_trait]
pub trait Platform: fmt::Debug + Send + Sync {
    fn host(&self) -> PlatformHost;
    fn capabilities(&self) -> PlatformCapabilities;
    async fn open_with_system(&self, path: &VfsPath) -> Result<(), DomainError>;
    async fn reveal_in_os(&self, path: &VfsPath) -> Result<(), DomainError>;
}
