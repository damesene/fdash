//! Port: reads the index of a plugin repository and downloads packages.

use std::fmt;

use async_trait::async_trait;
use fdash_application::ports::ByteSource;
use fdash_domain::{DomainError, DomainErrorCode, text_enum};

use super::{IndexPackage, PluginIndex};

text_enum! {
    /// Why a repository or a package cannot be had.
    RepositoryProblem {
        /// The server has no such file for us.
        NotAvailable = "notAvailable",
        /// No answer.
        Unreachable = "unreachable",
        /// A failure of the server.
        ServerError = "serverError",
        /// Not `https:`, or too many redirects.
        RefusedAddress = "refusedAddress",
        InvalidIndex = "invalidIndex",
        UnknownFormat = "unknownFormat",
        TooLarge = "tooLarge",
        WrongSize = "wrongSize",
        WrongChecksum = "wrongChecksum",
        Interrupted = "interrupted",
    }
}

impl RepositoryProblem {
    /// The error of a request that failed because of it, with `details.problem`.
    pub(crate) fn into_error(self) -> DomainError {
        let (code, message) = match self {
            Self::NotAvailable => (DomainErrorCode::NotFound, "The package is not available"),
            Self::WrongSize | Self::WrongChecksum => (
                DomainErrorCode::ValidationError,
                "The package is not the one the repository describes",
            ),
            _ => (
                DomainErrorCode::IoError,
                "The package could not be downloaded",
            ),
        };
        DomainError::new(code, message).with_details([("problem", self.as_str().into())])
    }
}

/// What reading an index answers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum IndexAnswer {
    Read {
        index: PluginIndex,
        /// For the next time.
        etag: Option<String>,
    },
    /// It is still the one with the `etag` given.
    Unchanged,
}

/// Talks to plugin repositories (ADR-0047). The network and the content of strangers are the work of a process of
/// its own (principle 3): what arrives here was checked there.
///
/// Promises:
/// - only `https:` addresses are asked, also after a redirect; time, size and the number of redirects are limited;
/// - an index is checked, its broken entries are left out and named;
/// - the bytes of a package end without an error only when their size and SHA-256 are those of the index. Else the
///   last item is an error with `details.problem`. Dropping the bytes ends the download.
#[async_trait]
pub(crate) trait PluginRepositoryClient: fmt::Debug + Send + Sync {
    async fn read_index(
        &self,
        url: &str,
        etag: Option<&str>,
    ) -> Result<IndexAnswer, RepositoryProblem>;

    async fn download(&self, package: &IndexPackage) -> Result<ByteSource, RepositoryProblem>;
}
