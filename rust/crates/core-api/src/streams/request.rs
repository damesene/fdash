//! A request for a stream route, as a transport received it.

use std::fmt;

use fdash_application::ports::{ByteSource, RequestMeta, byte_source};
use fdash_contracts::{DEVICE_KIND_HEADER, IDEMPOTENCY_KEY_HEADER, parse_revision_tag};
use fdash_domain::DomainError;
use fdash_json::{Json, JsonObject, MAX_SAFE_INTEGER};

use crate::dispatch::{ApiRequest, BaseRevision, Context, Input, RouteMatch, prepare};

/// A request for a stream route as a transport received it.
pub struct StreamRequest {
    pub route: RouteMatch,
    /// The decoded query.
    pub query: JsonObject,
    /// A `HEAD` request: headers only, nothing is read.
    pub head: bool,
    /// The headers, with `range`, `content-length` and `idempotency-key` among them.
    pub meta: RequestMeta,
    /// The bytes that follow the headers. They fail when the client goes away before their end.
    pub body: Option<ByteSource>,
}

impl fmt::Debug for StreamRequest {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("StreamRequest");
        fields.field("route", &self.route.route.name);
        fields.finish_non_exhaustive()
    }
}

impl StreamRequest {
    /// The request checked against its route, and the body.
    pub(super) async fn prepared(self, api: &Context) -> Result<(Input, ByteSource), DomainError> {
        let Self {
            route, query, meta, ..
        } = self;
        let request = ApiRequest::from_headers(&meta, route.params, query);
        let input = prepare(api.identity.as_ref(), route.route, request, &meta).await?;
        // A request without a body: an empty file.
        let body = self.body.unwrap_or_else(|| byte_source(Vec::new()));
        Ok((input, body))
    }

    /// Its `Content-Length` when it is a number (a chunked body has none).
    pub(super) fn content_length(&self) -> Option<u64> {
        let length = header(&self.meta, "content-length")?;
        if length.is_empty() || !length.bytes().all(|byte| byte.is_ascii_digit()) {
            return None;
        }
        let length: i64 = length.parse().ok()?;
        (length <= MAX_SAFE_INTEGER).then(|| length.unsigned_abs())
    }
}

/// The value of a header; one that came several times is joined, as HTTP reads it.
pub(super) fn header(meta: &RequestMeta, name: &str) -> Option<String> {
    let values: Vec<_> = meta.values(name).collect();
    (!values.is_empty()).then(|| values.join(", "))
}

impl ApiRequest {
    /// The parts that come in the headers: the `If-Match` revision, the idempotency key and the kind of device.
    pub fn from_headers(meta: &RequestMeta, params: JsonObject, query: JsonObject) -> Self {
        let revision = header(meta, "if-match").map(|tag| {
            parse_revision_tag(&tag).map_or(BaseRevision::Unreadable, BaseRevision::Revision)
        });
        Self {
            params: Some(Json::Object(params)),
            query: Some(Json::Object(query)),
            body: None,
            base_revision: revision,
            idempotency_key: header(meta, IDEMPOTENCY_KEY_HEADER),
            device: header(meta, DEVICE_KIND_HEADER),
        }
    }
}
