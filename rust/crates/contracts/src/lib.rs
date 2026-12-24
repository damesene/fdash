//! Counterpart of `packages/contracts`: every wire format, generated from the zod definitions.
//!
//! A message is read in three steps: [`Json::parse`] makes a value of the text, [`Schema::check`] finds
//! what is wrong with it as zod does, and the generated type is made from the checked value. The
//! last two together are [`Contract::parse`].

#[macro_use]
mod macros;

mod codec;
#[rustfmt::skip]
#[expect(
    clippy::large_enum_variant,
    clippy::struct_excessive_bools,
    reason = "the messages have these shapes"
)]
mod generated;
mod http;
mod ipc;
mod json;
mod number;
mod plugins;
mod schema;
mod text;
mod user_data;
mod when;

pub use codec::{Contract, Normalize, ReadError, Wire, normalize, parse_with};
pub use generated::*;
pub use http::{
    HttpMethod, RevisionRule, Route, Streaming, decode_query, parse_revision_tag, revision_tag,
};
pub use ipc::{
    FrameDecoder, FrameEvent, FrameRangeError, announced_worker_protocol_version,
    encode_frame_header, incompatible_worker_protocol_details, next_stream_id,
};
pub use json::{
    Json, JsonError, JsonObject, JsonSink, MAX_JSON_DEPTH, Record, TextSink, ValueSink,
};
pub use number::MAX_SAFE_INTEGER;
pub use plugins::{
    CategorySource, CategoryWarning, RuntimeMethod, command_category_warnings, network_allows,
    newer_manifest_version, parse_plugin_manifest, plugin_host_args,
};
pub use schema::{
    Bound, Field, Issue, LengthCheck, Literal, NumberCheck, OtherFields, Pattern, Schema,
    TaggedOption, TextCheck, TextFormat, WebUrl,
};
pub use text::{Units, WireText};
pub use user_data::{UserDataDefinition, UserDataShape};
pub use when::{WhenSyntaxError, check_when, format_when_error};
