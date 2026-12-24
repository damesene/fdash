//! Counterpart of `apps/server/src/transport/ws`.

mod event_connection;
mod event_sockets;
mod outbox;

pub(crate) use event_sockets::EventSockets;
