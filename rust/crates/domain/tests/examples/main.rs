//! Counterpart of `packages/domain/src/*.test.ts`: the domain rules as examples to read, one file per
//! TypeScript file. The vectors compare many more values with the TypeScript domain, but a failing
//! vector does not say which rule broke. Properties are in `tests/properties`, limits of very many
//! items in `tests/limits.rs`.

#![expect(clippy::expect_used, reason = "a test fails with a panic")]

mod conflict;
mod content_probe;
mod download_job;
mod entry_name;
mod job_factory;
mod job_label;
mod job_retry;
mod job_state_machine;
mod job_step;
mod mount;
mod name_filter;
mod name_rules;
mod partial_file;
mod plan;
mod plan_builder;
mod plan_template;
mod plan_validator;
mod plugin;
mod plugin_form;
mod rendition_size_policy;
mod semver;
mod step_intent;
mod support;
mod upload_job;
mod validate_mounts;
mod vfs_path;
