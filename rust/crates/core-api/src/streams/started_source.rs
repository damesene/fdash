//! Reads the first chunk of a file before any header is set, so that a file that cannot be read is still an
//! error answer.

use fdash_application::ports::ByteSource;
use fdash_domain::DomainError;
use futures_util::StreamExt as _;
use futures_util::stream;

/// Reads the first chunk of `source` before any header is set: the file is opened and verified then, and
/// a failure (replaced, gone) is still answered as a normal error (M1 recheck). The rest streams after it;
/// a failure later ends the body short.
pub(super) async fn started(mut source: ByteSource) -> Result<ByteSource, DomainError> {
    match source.next().await {
        None => Ok(stream::empty().boxed()),
        Some(first) => {
            let first = first?;
            Ok(stream::once(async { Ok(first) }).chain(source).boxed())
        }
    }
}

#[cfg(test)]
mod tests {
    use bytes::Bytes;
    use fdash_application::testing::run;
    use fdash_domain::{DomainError, DomainErrorCode};
    use futures_util::{StreamExt as _, stream};

    use super::started;

    fn gone() -> DomainError {
        DomainError::new(DomainErrorCode::NotFound, "Gone")
    }

    #[test]
    fn a_failure_before_the_first_bytes_is_a_value_and_a_later_one_ends_the_stream() {
        let early = stream::iter([Err(gone())]).boxed();
        assert_eq!(run(started(early)).err(), Some(gone()));
        let late = stream::iter([Ok(Bytes::from("a")), Err(gone())]).boxed();
        let chunks: Vec<_> = run(async { started(late).await.unwrap().collect().await });
        assert_eq!(chunks, [Ok(Bytes::from("a")), Err(gone())]);
    }
}
