//! The process that talks to plugin repositories, the core's side of it, the check of what they answer, and the file
//! that keeps their indexes.

mod address;
mod fetcher;
mod fetcher_process;
mod index_reader;
mod index_store;
mod process_client;
mod test_repository;

pub(crate) use fetcher_process::run_fetcher_process;
pub(crate) use index_store::JsonPluginIndexStore;
pub(crate) use process_client::{FETCHER_ARGUMENT, ProcessRepositoryClient};
pub(crate) use test_repository::{TEST_REPOSITORY_VARIABLE, TestRepository};
