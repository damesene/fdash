//! Counterpart of `packages/application/src/use-cases/*.test.ts`; one module for each file.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test ends where its own setup is wrong"
)]

mod use_cases {
    pub(crate) mod plugin_columns;
    pub(crate) mod plugin_commands;
    pub(crate) mod plugin_core;
    pub(crate) mod plugin_packages;
    pub(crate) mod plugin_pages;
    pub(crate) mod plugin_settings;
    pub(crate) mod plugins;
    pub(crate) mod read;
    pub(crate) mod renditions;
    pub(crate) mod settings;
    pub(crate) mod user_data_store;
}
