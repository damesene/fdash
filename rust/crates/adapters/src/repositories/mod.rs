//! Plugin repositories (ADR-0047): the process that talks to them, the core's side of it, and the check of what
//! they answer.

mod address;
mod fetcher;
mod index_reader;
mod process_client;

pub use fetcher::{FetcherEnd, run_fetcher};
pub use process_client::{FETCHER_ARGUMENT, ProcessRepositoryClient};
