//! Port: signs the short texts in capability URLs and checks them.

use std::fmt;

/// Signs and checks short texts carried in capability URLs (brief 8.7 `file.url`, C-33): the token
/// itself says what it grants, so nothing is stored per URL. The key never leaves the server
/// process; a token from another key (another start, another server) does not verify.
pub trait UrlSigner: fmt::Debug + Send + Sync {
    /// A URL-safe token (`[A-Za-z0-9_-]` and one `.`) carrying `payload`.
    fn sign(&self, payload: &str) -> String;

    /// The payload of a token this signer made, or `None` for anything else.
    fn verify(&self, token: &str) -> Option<String>;
}
