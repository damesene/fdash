//! One name of a path.

use std::rc::Rc;

use base64::Engine as _;
use base64::alphabet::STANDARD;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};

/// Canonical padding, any trailing bits: what the JavaScript plugin accepts.
const BASE64: GeneralPurpose = GeneralPurpose::new(
    &STANDARD,
    GeneralPurposeConfig::new()
        .with_decode_allow_trailing_bits(true)
        .with_decode_padding_mode(DecodePaddingMode::RequireCanonical),
);

/// Text when the name is valid UTF-8, otherwise its bytes in base64 (ADR-0004). Cheap to clone.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Segment {
    Text(Rc<str>),
    Bytes(Rc<str>),
}

impl Segment {
    pub fn text(text: &str) -> Self {
        Self::Text(text.into())
    }

    pub fn from_bytes(bytes: &[u8]) -> Self {
        match str::from_utf8(bytes) {
            Ok(text) => Self::text(text),
            Err(_) => Self::Bytes(BASE64.encode(bytes).into()),
        }
    }

    /// The length of the text that is kept.
    pub(crate) fn len(&self) -> usize {
        match self {
            Self::Text(text) | Self::Bytes(text) => text.len(),
        }
    }

    /// The bytes of the name; None when `Bytes` holds no base64.
    pub fn to_bytes(&self) -> Option<Vec<u8>> {
        match self {
            Self::Text(text) => Some(text.as_bytes().to_vec()),
            Self::Bytes(text) => BASE64.decode(text.as_bytes()).ok(),
        }
    }
}
