//! Answers whose lines are JSON values, sent as they come (ADR-0051, ADR-0057).

use bytes::Bytes;
use fdash_contracts::Wire;

use super::response::{ResponseBody, StreamResponse};

const JSON_LINES: &str = "application/x-ndjson";

pub(super) fn json_lines(body: ResponseBody) -> StreamResponse {
    StreamResponse::new(200, body)
        .with("content-type", JSON_LINES)
        .with("cache-control", "no-store")
        // A proxy that collects the answer would hold back what comes first.
        .with("x-accel-buffering", "no")
}

/// Each item as a line.
pub(super) fn lines_of<Item: Wire>(items: &[Item]) -> Bytes {
    let mut lines = String::new();
    for item in items {
        lines.push_str(&item.to_json_text());
        lines.push('\n');
    }
    lines.into()
}
