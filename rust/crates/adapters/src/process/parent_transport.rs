//! Counterpart of `packages/adapters-node/src/process/parent-transport.ts`.

use std::io;
use std::time::Duration;

use fdash_application::ports::{LinkEvents, MessageTransport, OutgoingStream};
use fdash_os::process::parent_link;

use super::incoming_streams::UnreadLimit;
use super::stream_transport::StreamTransport;

/// The child's side of the link that a launcher set up, of this core or of the Node core.
#[derive(Debug)]
pub struct ParentTransport(StreamTransport);

/// Takes the link to the parent, given the value of [`fdash_os::process::CHANNEL_FD_VARIABLE`]. Call it
/// first in `main`. Fails when the process was not started by an fdash launcher.
pub fn connect_to_parent(channel_fd: &str) -> io::Result<(ParentTransport, LinkEvents)> {
    connect_to_parent_with(channel_fd, UnreadLimit::Shared)
}

/// [`connect_to_parent`] with another limit for unread bytes, as the protocol of the link needs it.
pub fn connect_to_parent_with(
    channel_fd: &str,
    unread: UnreadLimit,
) -> io::Result<(ParentTransport, LinkEvents)> {
    let (transport, events) = StreamTransport::start(parent_link(channel_fd)?, unread)?;
    Ok((ParentTransport(transport), events))
}

impl ParentTransport {
    /// Closes the link and waits until the last message is with the parent (a job's result must reach
    /// it), at most for `limit`. Returns whether everything was written.
    pub fn close_and_wait(&self, limit: Duration) -> bool {
        self.close();
        self.0.wait_until_written(limit)
    }
}

impl MessageTransport for ParentTransport {
    fn send(&self, message: String) -> bool {
        self.0.send(message)
    }

    fn waiting_bytes(&self) -> usize {
        self.0.waiting_bytes()
    }

    fn wait_until_sent(&self) -> bool {
        self.0.wait_until_sent()
    }

    fn open_stream(&self) -> Box<dyn OutgoingStream> {
        self.0.open_stream()
    }

    fn close(&self) {
        // This process may end right after, whoever closes the link.
        self.0.finish();
    }
}
