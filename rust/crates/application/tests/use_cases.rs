//! Counterpart of `packages/application/src/use-cases/*.test.ts`; one module for each file.
#![expect(clippy::unwrap_used, reason = "a test ends where its setup is wrong")]

mod not_ported_lists;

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
    pub(crate) mod read;
    pub(crate) mod retry_job;
    pub(crate) mod start_draft;
    pub(crate) mod support;
    pub(crate) mod upload_file;
    pub(crate) mod upload_jobs;
    pub(crate) mod upload_stops;
}
