//! The compiled form of a component on disk, and what makes it safe to load.
//!
//! `Component::deserialize` runs what it is given: whoever writes the file runs code as this process. So the
//! file carries an HMAC-SHA256 with a key only the server has, over the digest of the component, wasmtime's
//! version and settings, and the compiled bytes. What is checked is loaded from the same buffer: a file mapped
//! or read again after the check could have changed.

use std::hash::{Hash as _, Hasher};
use std::path::{Path, PathBuf};
use std::{fs, io};

use hmac::{Hmac, KeyInit as _, Mac as _};
use sha2::{Digest as _, Sha256};
use wasmtime::component::Component;
use wasmtime::{Engine, Result};

const MAC_BYTES: usize = 32;

/// What wasmtime says about compatibility, fed into SHA-256: its own version is part of it.
struct Digester(Sha256);

impl Hasher for Digester {
    fn write(&mut self, bytes: &[u8]) {
        self.0.update(bytes);
    }
    fn finish(&self) -> u64 {
        0
    }
}

pub struct ComponentCache {
    pub folder: PathBuf,
    pub key: [u8; 32],
}

/// Where a component came from, for the tests and the log.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Origin {
    Compiled,
    Cached,
    /// A file was there and was not used.
    Refused,
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

impl ComponentCache {
    /// Opens the folder; the key is made at the first use. In fdash the server would hand the key over.
    pub fn open(folder: &Path) -> io::Result<Self> {
        fs::create_dir_all(folder)?;
        let at = folder.join("key");
        let key = match fs::read(&at).map(<[u8; 32]>::try_from) {
            Ok(Ok(key)) => key,
            _ => {
                let mut key = [0; 32];
                getrandom::fill(&mut key).map_err(io::Error::other)?;
                fs::write(&at, key)?;
                key
            }
        };
        Ok(Self {
            folder: folder.to_owned(),
            key,
        })
    }

    fn identity(engine: &Engine, wasm: &[u8]) -> [u8; 32] {
        let mut digester = Digester(Sha256::new());
        engine.precompile_compatibility_hash().hash(&mut digester);
        digester.0.update(Sha256::digest(wasm));
        digester.0.finalize().into()
    }

    fn mac(&self, identity: &[u8; 32], compiled: &[u8]) -> Hmac<Sha256> {
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.key).expect("any length is a key");
        mac.update(identity);
        mac.update(compiled);
        mac
    }

    pub fn file(&self, engine: &Engine, wasm: &[u8]) -> PathBuf {
        self.folder
            .join(format!("{}.cwasm", hex(&Self::identity(engine, wasm))))
    }

    pub fn load(&self, engine: &Engine, wasm: &[u8]) -> Result<(Component, Origin)> {
        let identity = Self::identity(engine, wasm);
        let at = self.file(engine, wasm);
        let mut origin = Origin::Compiled;
        if let Ok(stored) = fs::read(&at) {
            origin = Origin::Refused;
            if let Some((mac, compiled)) = stored.split_at_checked(MAC_BYTES)
                && self.mac(&identity, compiled).verify_slice(mac).is_ok()
                // SAFETY: the MAC shows that these very bytes were written by a holder of the key, for this
                // component and this build of wasmtime.
                && let Ok(component) = unsafe { Component::deserialize(engine, compiled) }
            {
                return Ok((component, Origin::Cached));
            }
        }
        let compiled = engine.precompile_component(wasm)?;
        let mut stored = self
            .mac(&identity, &compiled)
            .finalize()
            .into_bytes()
            .to_vec();
        stored.extend_from_slice(&compiled);
        // In place at once, so nobody reads half of it. A cache that cannot be written costs only time.
        let partial = at.with_extension(format!("{}.part", std::process::id()));
        let _unwritten = fs::write(&partial, stored).and_then(|()| fs::rename(&partial, &at));
        // SAFETY: these bytes come from the compiler above.
        Ok((
            unsafe { Component::deserialize(engine, &compiled)? },
            origin,
        ))
    }
}
