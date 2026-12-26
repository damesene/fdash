//! The executor on roots in memory and on disk.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "a test makes files of its own and fails with a panic"
)]

#[cfg(target_os = "linux")]
mod changed_disk;
mod changed_results;
mod dependent_operations;
mod edited_file;
mod edited_file_local;
mod edited_file_property;
mod fewer_calls;
mod folder_order;
mod folder_views;
mod killed_plan;
mod listing_pages;
mod meeting_names;
mod new_folder_old_name;
mod new_item_old_name;
mod new_item_old_name_local;
mod output_folder_names;
mod overlapping_roots;
mod plan_executor;
mod plugin_operation;
mod refused_marker;
mod repeated_creation_time;
mod replaced_copy;
mod resumed_plan;
mod step_order;
mod step_records;
mod support;
mod target_names;
