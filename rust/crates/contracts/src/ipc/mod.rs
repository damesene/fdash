//! Counterpart of `packages/contracts/src/ipc`: the rules of the process links around the messages.

mod link_frames;
mod worker_protocol;

pub use link_frames::{
    LinkFrameDecoder, LinkFrameEncoder, LinkFrameEvent, LinkFrameKind, next_stream_id,
};
pub use worker_protocol::{
    announced_worker_protocol_version, incompatible_worker_protocol_details,
};
