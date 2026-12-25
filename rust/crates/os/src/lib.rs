//! System calls and process starts behind a safe interface: the one crate with `unsafe` code (ADR-0040, 6).

#[cfg(not(any(target_os = "linux", windows)))]
compile_error!(
    "the Rust core runs on Linux and Windows only (docs/progress/rust-plan.md, section 2)"
);

pub mod compiled_plugin;
pub mod fs;
pub mod process;
