//! Counterpart of the tests in `packages/job-runtime/src/executor`.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test makes files of its own and fails with a panic"
)]

mod fewer_calls;
mod folder_views;
mod killed_plan;
mod listing_pages;
mod meeting_names;
mod overlapping_roots;
mod plan_executor;
mod plugin_operation;
mod refused_marker;
mod replaced_copy;
mod resumed_plan;
mod step_order;
mod support;
mod target_names;
