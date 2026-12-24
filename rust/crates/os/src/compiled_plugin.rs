//! No counterpart: the compiled form of a WebAssembly plugin as a file, and what makes it safe to load
//! (ADR-0042).
//!
//! It is machine code: who writes the file runs code in the process that loads it. So the file starts with an
//! HMAC-SHA256 of its bytes, with a key that only the running server has and gives to the plugin's process.

use std::fmt::{self, Write as _};
use std::io::{self, Read};

use hmac::{Hmac, KeyInit as _, Mac as _};
use sha2::Sha256;

/// What stands in the file before the compiled bytes.
pub const SEAL_BYTES: usize = 32;
const KEY_BYTES: usize = 32;

/// The key of one run of the server.
pub struct CacheKey([u8; KEY_BYTES]);

/// The key of one file. It proves nothing about any other.
#[derive(Clone, PartialEq, Eq)]
pub struct FileKey([u8; KEY_BYTES]);

impl fmt::Debug for CacheKey {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("CacheKey(..)")
    }
}

impl fmt::Debug for FileKey {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("FileKey(..)")
    }
}

#[expect(clippy::expect_used, reason = "HMAC takes a key of any length")]
fn hmac(key: &[u8]) -> Hmac<Sha256> {
    Hmac::new_from_slice(key).expect("any length is a key")
}

impl CacheKey {
    /// `random` must be bytes nobody can guess.
    pub fn new(random: [u8; KEY_BYTES]) -> Self {
        Self(random)
    }

    /// The key of the file with this name, so a file under the name of another is not accepted either.
    pub fn of_file(&self, name: &str) -> FileKey {
        FileKey(
            hmac(&self.0)
                .chain_update(name)
                .finalize()
                .into_bytes()
                .into(),
        )
    }
}

impl FileKey {
    /// 64 hexadecimal digits.
    pub fn to_hex(&self) -> String {
        let mut text = String::with_capacity(2 * KEY_BYTES);
        for byte in self.0 {
            // Writing to a string never fails.
            let _written = write!(text, "{byte:02x}");
        }
        text
    }

    pub fn from_hex(text: &str) -> Option<Self> {
        let (pairs, []) = text.as_bytes().as_chunks::<2>() else {
            return None;
        };
        let bytes = pairs.iter().map(|pair| {
            let pair = str::from_utf8(pair).ok()?;
            u8::from_str_radix(pair, 16).ok()
        });
        let bytes: Option<Vec<u8>> = bytes.collect();
        bytes?.try_into().ok().map(Self)
    }

    /// What stands in the file before the compiled bytes.
    pub fn seal(&self, compiled: &[u8]) -> [u8; SEAL_BYTES] {
        let mac = hmac(&self.0).chain_update(compiled);
        mac.finalize().into_bytes().into()
    }

    /// The compiled bytes of a file; `None` when a holder of the key did not write exactly these.
    pub fn open<'file>(&self, file: &'file [u8]) -> Option<&'file [u8]> {
        let (seal, compiled) = file.split_at_checked(SEAL_BYTES)?;
        let mac = hmac(&self.0).chain_update(compiled);
        mac.verify_slice(seal).is_ok().then_some(compiled)
    }

    /// Whether a holder of the key wrote exactly this file. It is read in pieces.
    pub fn is_of(&self, mut file: impl Read) -> io::Result<bool> {
        let mut seal = [0; SEAL_BYTES];
        match file.read_exact(&mut seal) {
            Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => return Ok(false),
            read => read?,
        }
        let mut mac = hmac(&self.0);
        let mut piece = vec![0; 64 << 10];
        loop {
            let read = file.read(&mut piece)?;
            match piece.get(..read) {
                Some([]) | None => return Ok(mac.verify_slice(&seal).is_ok()),
                Some(piece) => mac.update(piece),
            }
        }
    }
}

/// Loads a component from the bytes of its file. They are checked and loaded from the same memory: a file read
/// or mapped again after the check could have changed.
#[cfg(feature = "wasmtime")]
pub fn load_component(
    engine: &wasmtime::Engine,
    key: &FileKey,
    file: &[u8],
) -> wasmtime::Result<wasmtime::component::Component> {
    let compiled = key.open(file);
    let compiled = compiled.ok_or_else(|| {
        wasmtime::format_err!("The compiled plugin was changed by another program")
    })?;
    // SAFETY: the bytes must come from `Engine::precompile_component`, unchanged. The seal shows that the server
    // wrote these very bytes, and it writes nothing but the answer of its compiler. wasmtime itself refuses the
    // output of another version or other settings.
    unsafe { wasmtime::component::Component::deserialize(engine, compiled) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_very_bytes_under_their_own_name_open() {
        let cache = CacheKey::new([7; KEY_BYTES]);
        let key = cache.of_file("a");
        let mut file = key.seal(b"code").to_vec();
        file.extend(b"code");
        assert_eq!(key.open(&file), Some(&b"code"[..]));
        assert!(key.is_of(&*file).unwrap());
        assert!(!cache.of_file("b").is_of(&*file).unwrap());
        assert_eq!(cache.of_file("b").open(&file), None);
        let later = CacheKey::new([8; KEY_BYTES]);
        assert_eq!(later.of_file("a").open(&file), None);
        for at in 0..file.len() {
            let mut damaged = file.clone();
            damaged[at] ^= 1;
            assert_eq!(key.open(&damaged), None, "byte {at}");
            assert_eq!(key.open(&file[..at]), None, "{at} bytes");
            assert!(!key.is_of(&*damaged).unwrap());
            assert!(!key.is_of(&file[..at]).unwrap());
        }
    }

    #[test]
    fn a_key_travels_as_text() {
        let key = CacheKey::new([7; KEY_BYTES]).of_file("a");
        let text = key.to_hex();
        assert_eq!(text.len(), 64);
        assert_eq!(FileKey::from_hex(&text), Some(key.clone()));
        for wrong in [
            "",
            "0",
            &"z".repeat(64),
            &"0".repeat(62),
            &format!("{text}00"),
        ] {
            assert_eq!(FileKey::from_hex(wrong), None, "{wrong}");
        }
        assert_eq!(format!("{key:?}"), "FileKey(..)");
    }
}
