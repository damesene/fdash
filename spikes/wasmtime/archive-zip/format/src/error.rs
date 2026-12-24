//! Why an archive cannot be read.

use std::borrow::Cow;

/// The archive (or an entry in it) is malformed, truncated, or uses a feature this reader does not support.
/// The message is plain English, fit to show to the user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FormatError(pub Cow<'static, str>);

impl FormatError {
    pub(crate) const fn new(message: &'static str) -> Self {
        Self(Cow::Borrowed(message))
    }

    pub(crate) const fn truncated() -> Self {
        Self::new("The zip archive is truncated")
    }
}

/// A broken archive, or a failure of what it is read from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error<E> {
    Format(FormatError),
    Source(E),
}

impl<E> From<FormatError> for Error<E> {
    fn from(error: FormatError) -> Self {
        Self::Format(error)
    }
}
