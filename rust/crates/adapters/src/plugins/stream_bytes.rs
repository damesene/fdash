//! Counterpart of `packages/adapters-node/src/plugins/stream-bytes.ts`.

use fdash_application::ports::{ByteSource, IncomingStream, OutgoingStream};
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::{StreamExt as _, stream};

/// Copies bytes into a stream toward a plugin process (a `source.read` result), as fast as the plugin
/// reads. After a failure the stream is dropped, so the plugin's read fails instead of seeing a short
/// file.
pub(super) async fn pump(mut source: ByteSource, mut stream: Box<dyn OutgoingStream>) {
    while let Some(chunk) = source.next().await {
        let Ok(chunk) = chunk else { return };
        if stream.write(chunk).await.is_err() {
            return;
        }
    }
    // The plugin's process may be gone; then nobody reads.
    let _ended = stream.end().await;
}

/// The bytes a plugin process writes into a stream (a `vfs.read` result). The plugin aborting the
/// stream, or its process ending, fails the read with `PLUGIN_ERROR`; dropping it cancels the rest.
pub(super) fn stream_bytes(incoming: Box<dyn IncomingStream>, plugin_id: &str) -> ByteSource {
    let plugin_id = plugin_id.to_owned();
    let bytes = stream::unfold(Some(incoming), move |incoming| {
        let plugin_id = plugin_id.clone();
        async move {
            let mut incoming = incoming?;
            match incoming.next().await? {
                Ok(chunk) => Some((Ok(chunk), Some(incoming))),
                Err(error) => {
                    let message = "The plugin failed while reading the file";
                    let failure = DomainError::new(DomainErrorCode::PluginError, message)
                        .with_details([
                            ("pluginId", plugin_id.into()),
                            ("reason", error.to_string().into()),
                        ]);
                    Some((Err(failure), None))
                }
            }
        }
    });
    bytes.boxed()
}

#[cfg(test)]
mod tests {
    use bytes::Bytes;
    use fdash_application::ports::{LinkEvent, MessageTransport as _, byte_source};
    use fdash_application::testing::{InMemoryTransport, run, transport_pair};

    use super::*;

    /// What arrives of `source` at the other end of a link.
    fn carried(
        source: impl FnOnce(&InMemoryTransport) -> ByteSource,
    ) -> Vec<Result<Bytes, DomainError>> {
        let [(from, _), (_, mut to)] = transport_pair();
        run(async {
            pump(source(&from), from.open_stream()).await;
            let Some(LinkEvent::Stream(stream)) = to.recv().await else {
                panic!("no stream");
            };
            stream_bytes(stream, "zip").collect().await
        })
    }

    #[test]
    fn bytes_arrive_whole() {
        assert_eq!(carried(|_| byte_source("PK")), [Ok("PK".into())]);
    }

    #[test]
    fn a_source_that_fails_fails_the_reader() {
        let gone = DomainError::new(DomainErrorCode::IoError, "gone");
        let received = carried(|_| stream::iter([Ok("P".into()), Err(gone)]).boxed());
        let failure = DomainError::new(
            DomainErrorCode::PluginError,
            "The plugin failed while reading the file",
        );
        let details = [
            ("pluginId", "zip".into()),
            ("reason", "Stream aborted by sender".into()),
        ];
        let expected = [Ok("P".into()), Err(failure.with_details(details))];
        assert_eq!(received, expected);
    }
}
