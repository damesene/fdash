//! No counterpart (ADR-0040, 6): system calls and process starts behind a safe interface.

#[cfg(not(any(target_os = "linux", windows)))]
compile_error!(
    "the Rust core runs on Linux and Windows only (docs/progress/rust-plan.md, section 2)"
);

pub mod fs;
pub mod process;
