//! Counterpart of `security-headers.ts`, `plugin-page-headers.ts` and `rendition-headers.ts` in
//! `apps/server/src/transport/http`: every `Content-Security-Policy` the server sends, in one place so
//! they are reviewed together (brief 12, m6-plan item 9). Each kind of response gets exactly one.

/// Names and values of headers.
pub(super) type HeaderSet = &'static [(&'static str, &'static str)];

/// The web app (brief 12: `default-src 'self'`). Scripts only from the app's own files, never inline ones
/// or `eval`. `<style>` elements are allowed because Radix dialogs lock scrolling with a generated one
/// whose rules depend on the scrollbar width, so no hash fits; `style` attributes in markup stay
/// forbidden. `connect-src 'self'` covers the API and the event WebSocket. The app is never framed.
const APP_CSP: &str = concat!(
    "default-src 'self'; script-src 'self'; style-src 'self'; ",
    "style-src-elem 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; ",
    "connect-src 'self'; frame-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; ",
    "form-action 'self'; frame-ancestors 'none'"
);

/// User file content (brief 12): a sandbox without scripts, forms, plugins or same-origin access, so an
/// HTML or SVG file opened directly never runs in the app's origin. No `frame-ancestors`: a plugin page
/// (an opaque origin) may frame a capability URL.
const FILE_CONTENT_CSP: &str =
    "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'";

/// Plugin page files (brief 8.7): `sandbox allow-scripts` gives a page an opaque origin even when it is
/// opened directly in a tab, so plugin code never runs with the app's origin; the rest allows only the
/// page's own files, images and media also from this server (capability URLs), and framing only by the
/// app.
const PLUGIN_PAGE_CSP: &str = concat!(
    "sandbox allow-scripts; default-src 'none'; script-src 'self'; ",
    "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; ",
    "font-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; ",
    "form-action 'none'"
);

/// Any other answer (JSON, errors): nothing may load or run, and it is never framed.
pub(super) const DEFAULT_CSP: &str =
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/// Headers of every file of the web app.
pub const APP_HEADERS: &[(&str, &str)] = &[
    ("content-security-policy", APP_CSP),
    ("x-content-type-options", "nosniff"),
    ("referrer-policy", "same-origin"),
];

/// Headers every file content response carries.
pub(super) const CONTENT_HEADERS: HeaderSet = &[
    ("content-security-policy", FILE_CONTENT_CSP),
    ("x-content-type-options", "nosniff"),
    ("cross-origin-resource-policy", "same-origin"),
];

/// Headers of every plugin page file. A sandboxed page's requests come from an opaque origin, so module
/// scripts and fetches need `Access-Control-Allow-Origin: *` and `<img>` and `<script>` need a
/// cross-origin resource policy; the files are the plugin's own code, the same for every user.
pub(super) const PLUGIN_ASSET_HEADERS: HeaderSet = &[
    ("content-security-policy", PLUGIN_PAGE_CSP),
    ("x-content-type-options", "nosniff"),
    ("access-control-allow-origin", "*"),
    ("cross-origin-resource-policy", "cross-origin"),
    ("referrer-policy", "no-referrer"),
];

/// Headers of file content read by capability (C-33): the file content policy, readable from any origin
/// and without cookies, because plugin pages have an opaque origin; the range headers are exposed so a
/// page can read a file in parts.
pub(super) const CAPABILITY_CONTENT_HEADERS: HeaderSet = &[
    ("content-security-policy", FILE_CONTENT_CSP),
    ("x-content-type-options", "nosniff"),
    ("access-control-allow-origin", "*"),
    (
        "access-control-expose-headers",
        "content-range, content-length, accept-ranges, content-type",
    ),
    ("cross-origin-resource-policy", "cross-origin"),
    ("referrer-policy", "no-referrer"),
];

/// The answer to a CORS preflight of a capability URL (a fetch with a `Range` header).
pub(super) const CAPABILITY_PREFLIGHT_HEADERS: HeaderSet = &[
    ("access-control-allow-origin", "*"),
    ("access-control-allow-methods", "GET, HEAD"),
    ("access-control-allow-headers", "range"),
    ("access-control-max-age", "600"),
];

/// Headers of a rendition: an image readable from any origin without cookies (the token carries the right
/// to read it, like a capability URL) and nothing active.
pub(super) const RENDITION_HEADERS: HeaderSet = &[
    ("content-security-policy", "sandbox; default-src 'none'"),
    ("x-content-type-options", "nosniff"),
    ("access-control-allow-origin", "*"),
    ("cross-origin-resource-policy", "cross-origin"),
    ("referrer-policy", "no-referrer"),
];
