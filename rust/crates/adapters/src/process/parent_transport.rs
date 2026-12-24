//! Counterpart of `packages/adapters-node/src/process/parent-transport.ts`.

use std::io;
use std::time::Duration;

use fdash_application::ports::{LinkEvents, MessageTransport, OutgoingStream};
use fdash_os::process::parent_link;

use super::stream_transport::{Peer, StreamTransport};

/// The child's side of the link that a launcher set up.
#[derive(Debug)]
pub struct ParentTransport(StreamTransport);

/// Takes the link to the parent, which is this process's stdin and stdout. Call it first in `main`: what the
/// process prints from then on goes to its stderr. Fails when the process was not started with a link.
pub fn connect_to_parent() -> io::Result<(ParentTransport, LinkEvents)> {
    let (transport, events) = StreamTransport::start(parent_link()?, Peer::Parent)?;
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
        self.0.close();
    }
}
