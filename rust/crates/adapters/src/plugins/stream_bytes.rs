//! Counterpart of `packages/adapters-node/src/plugins/stream-bytes.ts`.

use bytes::Bytes;
use fdash_application::ports::{
    ByteReader, ByteSource, CancelSignal, IncomingStream, OutgoingStream, StreamError,
};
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
                Err(error) => Some((Err(read_failure(&plugin_id, error)), None)),
            }
        }
    });
    bytes.boxed()
}

fn read_failure(plugin_id: &str, error: StreamError) -> DomainError {
    let message = "The plugin failed while reading the file";
    DomainError::new(DomainErrorCode::PluginError, message).with_details([
        ("pluginId", plugin_id.into()),
        ("reason", error.to_string().into()),
    ])
}

/// [`stream_bytes`] for the threads of a job.
#[derive(Debug)]
pub struct StreamReader {
    incoming: Box<dyn IncomingStream>,
    plugin_id: String,
    rest: Bytes,
}

impl StreamReader {
    pub fn new(incoming: Box<dyn IncomingStream>, plugin_id: &str) -> Self {
        Self {
            incoming,
            plugin_id: plugin_id.to_owned(),
            rest: Bytes::new(),
        }
    }
}

impl ByteReader for StreamReader {
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError> {
        while self.rest.is_empty() {
            match self.incoming.next_blocking() {
                Some(Ok(chunk)) => self.rest = chunk,
                Some(Err(error)) => return Err(read_failure(&self.plugin_id, error)),
                None => return Ok(0),
            }
        }
        let length = buffer.len().min(self.rest.len());
        let (target, _) = buffer.split_at_mut(length);
        target.copy_from_slice(&self.rest.split_to(length));
        Ok(length)
    }
}

/// Bytes sent at a time.
const CHUNK: usize = 64 * 1024;

/// Sends bytes from a thread of a job, as fast as the other side reads, and ends the stream. After a
/// failure or a cancel the stream is aborted, so the other side does not take a part for the whole. `sent`
/// hears how many bytes were read, before they are sent.
pub fn send_bytes(
    data: &mut dyn ByteReader,
    mut stream: Box<dyn OutgoingStream>,
    signal: &CancelSignal,
    mut sent: impl FnMut(u64),
) -> Result<(), DomainError> {
    let closed = |_| DomainError::new(DomainErrorCode::IoError, "Transport disconnected");
    loop {
        if signal.is_cancelled() {
            let message = "The job was cancelled";
            return Err(DomainError::new(DomainErrorCode::Cancelled, message));
        }
        let mut buffer = vec![0; CHUNK];
        let length = data.read(&mut buffer)?;
        if length == 0 {
            return stream.end_blocking().map_err(closed);
        }
        buffer.truncate(length);
        sent(u64::try_from(length).unwrap_or(u64::MAX));
        stream.write_blocking(buffer.into()).map_err(closed)?;
    }
}

#[cfg(test)]
mod tests {
    use fdash_application::ports::{
        BytesReader, CancelSource, LinkEvent, MessageTransport as _, byte_source,
    };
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

    /// What a thread of a job reads of the bytes that another one sends.
    fn sent(is_cancelled: bool) -> (Result<(), DomainError>, u64, Result<Vec<u8>, DomainError>) {
        let [(from, _), (_, mut to)] = transport_pair();
        let cancel = CancelSource::new();
        if is_cancelled {
            cancel.cancel();
        }
        let mut count = 0;
        let mut data = BytesReader::new("PK and more");
        let stream = from.open_stream();
        let sent = send_bytes(&mut data, stream, &cancel.signal(), |bytes| count += bytes);
        let Some(LinkEvent::Stream(stream)) = to.blocking_recv() else {
            panic!("no stream");
        };
        let mut reader = StreamReader::new(stream, "zip");
        let (mut received, mut buffer) = (Vec::new(), [0; 4]);
        let read = loop {
            match reader.read(&mut buffer) {
                Ok(0) => break Ok(received),
                Ok(length) => received.extend_from_slice(&buffer[..length]),
                Err(error) => break Err(error),
            }
        };
        (sent, count, read)
    }

    #[test]
    fn a_job_sends_and_reads_bytes_from_its_threads() {
        assert_eq!(sent(false), (Ok(()), 11, Ok(b"PK and more".to_vec())));
    }

    #[test]
    fn a_cancelled_job_aborts_what_it_sends() {
        let (sent, count, read) = sent(true);
        assert_eq!(
            sent.map_err(|error| error.code),
            Err(DomainErrorCode::Cancelled)
        );
        assert_eq!(count, 0);
        assert!(read.is_err());
    }
}
