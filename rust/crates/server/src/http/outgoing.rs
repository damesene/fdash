//! No counterpart: turns the neutral answers of the core API into those of the HTTP library.

use std::io;

use axum::body::Body;
use axum::http::StatusCode;
use axum::response::Response;
use fdash_core_api::{ResponseBody, StreamResponse};
use futures_util::TryStreamExt as _;

/// `answer` as HTTP. A body that fails midway ends the connection, so the client never takes a part of
/// a file for the whole.
pub(super) fn to_http(answer: StreamResponse) -> Response {
    let mut response = Response::builder().status(answer.status);
    for (name, value) in answer.headers.iter() {
        response = response.header(name, value);
    }
    let body = match answer.body {
        ResponseBody::Empty => Body::empty(),
        ResponseBody::Whole(bytes) => Body::from(bytes),
        ResponseBody::Stream(bytes) => {
            Body::from_stream(bytes.map_err(|error| io::Error::other(error.message)))
        }
    };
    response.body(body).unwrap_or_else(|_| {
        // A header value that is none: every value the core API sets is ASCII text.
        let mut failed = Response::new(Body::empty());
        *failed.status_mut() = StatusCode::INTERNAL_SERVER_ERROR;
        failed
    })
}
