//! Counterpart of `revisionTag` and `parseRevisionTag` in `packages/contracts/src/http/route.ts`.

/// The most digits a revision has: every such number fits `u64`.
const MAX_DIGITS: usize = 16;

/// The `ETag` and `If-Match` value of a revision: a strong entity tag, `"7"`.
pub fn revision_tag(revision: u64) -> String {
    format!("\"{revision}\"")
}

/// The revision in an `If-Match` header; `None` when the header is not one revision tag.
pub fn parse_revision_tag(header: &str) -> Option<u64> {
    let digits = header.trim().strip_prefix('"')?.strip_suffix('"')?;
    let plain = digits.bytes().all(|byte| byte.is_ascii_digit());
    let padded = digits.len() > 1 && digits.starts_with('0');
    if !plain || padded || digits.len() > MAX_DIGITS {
        return None;
    }
    digits.parse().ok()
}
