//! Files of plugin pages in memory, and a signer for their URLs.

use std::collections::HashMap;
use std::fmt::Write as _;
use std::sync::Mutex;

use async_trait::async_trait;
use bytes::Bytes;
use fdash_domain::{DomainError, DomainErrorCode};

use super::recording::lock;
use crate::ports::{PluginAsset, PluginAssetReader, UrlSigner, byte_source};

/// Plugin page files by `<location>/<file>`.
#[derive(Debug, Default)]
pub struct InMemoryPluginAssetReader(Mutex<HashMap<String, Bytes>>);

impl InMemoryPluginAssetReader {
    pub fn seed(&self, location: &str, file: &str, text: &str) -> &Self {
        let bytes = Bytes::copy_from_slice(text.as_bytes());
        lock(&self.0).insert(format!("{location}/{file}"), bytes);
        self
    }
}

#[async_trait]
impl PluginAssetReader for InMemoryPluginAssetReader {
    async fn read(&self, location: &str, file: &[String]) -> Result<PluginAsset, DomainError> {
        let name = format!("{location}/{}", file.join("/"));
        let bytes = lock(&self.0).get(&name).cloned();
        let bytes = bytes
            .ok_or_else(|| DomainError::new(DomainErrorCode::NotFound, "No such plugin file"))?;
        Ok(PluginAsset {
            size: u64::try_from(bytes.len()).unwrap_or(u64::MAX),
            mtime_ms: 0,
            data: byte_source(bytes),
        })
    }
}

/// A signer for tests: the payload's bytes in hex, then a fixed mark. Tokens of another key do not
/// verify.
#[derive(Debug)]
pub struct FakeUrlSigner {
    pub key: &'static str,
}

impl Default for FakeUrlSigner {
    fn default() -> Self {
        Self { key: "test" }
    }
}

impl UrlSigner for FakeUrlSigner {
    fn sign(&self, payload: &str) -> String {
        let mut token = String::new();
        for byte in payload.bytes() {
            write!(token, "{byte:02x}").expect("a string takes any text");
        }
        token + "." + self.key
    }

    fn verify(&self, token: &str) -> Option<String> {
        let (body, mark) = token.split_once('.')?;
        let pairs = body.as_bytes().chunks(2);
        let bytes = pairs.map(|pair| u8::from_str_radix(str::from_utf8(pair).ok()?, 16).ok());
        let payload = String::from_utf8(bytes.collect::<Option<_>>()?).ok()?;
        // Compared as a whole, so another spelling of the hex digits does not verify either.
        (mark == self.key && self.sign(&payload) == token).then_some(payload)
    }
}
