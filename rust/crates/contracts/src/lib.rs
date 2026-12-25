//! Every wire format, generated from the zod definitions in `packages/contracts`, and what reads and checks a
//! message.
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
mod plugins;
mod schema;
mod user_data;
mod when;

pub use fdash_json::{
    Json, JsonError, JsonObject, JsonSink, MAX_JSON_DEPTH, MAX_SAFE_INTEGER, Record, TextSink,
    Units, ValueSink, WireText,
};

pub use codec::{Contract, Normalize, ReadError, Wire, normalize, parse_with};
pub use generated::*;
pub use http::{
    HttpMethod, RevisionRule, Route, Streaming, decode_query, parse_revision_tag, revision_tag,
};
pub use ipc::{
    LinkFrameDecoder, LinkFrameEncoder, LinkFrameEvent, LinkFrameKind,
    announced_worker_protocol_version, incompatible_worker_protocol_details, next_stream_id,
};
pub use plugins::{
    CategorySource, CategoryWarning, PluginHostArgs, RefusedUrl, RuntimeMethod, allowed_url,
    command_category_warnings, network_allows, newer_manifest_version, parse_plugin_host_args,
    parse_plugin_manifest, plugin_host_args, renamed_manifest_field, rpc_codes,
};
pub use schema::{
    Bound, Field, Issue, LengthCheck, Literal, NumberCheck, OtherFields, Pattern, Schema,
    TaggedOption, TextCheck, TextFormat, WebUrl,
};
pub use user_data::{UserDataDefinition, UserDataShape};
pub use when::{WhenSyntaxError, check_when, format_when_error};
