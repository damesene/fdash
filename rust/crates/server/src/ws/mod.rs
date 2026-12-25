//! The events of the core over WebSocket.

mod event_connection;
mod event_sockets;
mod outbox;

pub(crate) use event_sockets::EventSockets;
