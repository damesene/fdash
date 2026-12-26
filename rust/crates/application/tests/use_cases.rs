//! The use cases on ports in memory.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test ends where its own setup is wrong"
)]

mod use_cases {
    pub(crate) mod access;
    pub(crate) mod access_plugin_probes;
    pub(crate) mod access_probes;
    pub(crate) mod access_seeds;
    pub(crate) mod clear_finished_jobs;
    pub(crate) mod download_jobs;
    pub(crate) mod draft_races;
    pub(crate) mod drafts;
    pub(crate) mod jobs;
    pub(crate) mod plans;
    pub(crate) mod plugin_columns;
    pub(crate) mod plugin_commands;
    pub(crate) mod plugin_core;
    pub(crate) mod plugin_data;
    pub(crate) mod plugin_packages;
    pub(crate) mod plugin_pages;
    pub(crate) mod plugin_repositories;
    pub(crate) mod plugin_screens;
    pub(crate) mod plugin_settings;
    pub(crate) mod plugin_tasks;
    pub(crate) mod plugins;
    pub(crate) mod read;
    pub(crate) mod renditions;
    pub(crate) mod retry_job;
    pub(crate) mod settings;
    pub(crate) mod start_draft;
    pub(crate) mod support;
    pub(crate) mod text_scans;
    pub(crate) mod upload_file;
    pub(crate) mod upload_jobs;
    pub(crate) mod upload_stops;
    pub(crate) mod user_data_store;
}
