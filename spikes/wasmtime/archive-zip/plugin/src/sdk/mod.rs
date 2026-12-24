//! What a plugin written in Rust needs besides the generated bindings, and nothing about zip: the later crate
//! `fdash-plugin-sdk` (ADR-0042).

pub(crate) mod errors;
pub(crate) mod files;
pub(crate) mod paging;
pub(crate) mod streams;
