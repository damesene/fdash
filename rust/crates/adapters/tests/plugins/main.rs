//! Plugin packages on disk: found, read, unpacked, installed and removed.

#![expect(
    clippy::disallowed_methods,
    clippy::panic,
    clippy::unwrap_used,
    reason = "a test prepares files and ends where its setup is wrong"
)]

mod asset_reader;
mod discovery;
mod folder;
mod package_manager;
mod zip_extract;
mod zip_writer;
