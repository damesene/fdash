//! Counterpart of `packages/contracts/src/ipc`: the rules of the process links around the messages.

mod framing;
mod worker_protocol;

pub use framing::{FrameDecoder, FrameEvent, FrameRangeError, encode_frame_header, next_stream_id};
pub use worker_protocol::{
    announced_worker_protocol_version, incompatible_worker_protocol_details,
};
