//! Counterpart of `apps/server/src/transport/fetch/fetch-static.ts`.

use std::collections::HashMap;
use std::fmt;
use std::io;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::body::Bytes;
use fdash_application::ports::RequestMeta;
use fdash_application::use_cases::ContentRange;
use fdash_contracts::API_PREFIX;
use fdash_core_api::{APP_HEADERS, RequestedRange, ResponseBody, StreamResponse, parse_range};
use percent_encoding::percent_decode_str;

use super::content_type::content_type;

const INDEX: &str = "index.html";
/// Hashed build assets never change under their name (Vite puts a content hash in it).
const ASSETS: &str = "assets/";
const IMMUTABLE: &str = "public, max-age=31536000, immutable";
/// Everything else may change with any deployment: the browser revalidates before each use. The page,
/// the service worker (`sw.js`) and the manifest must never be served stale from an HTTP cache, or a
/// client would keep an old version (brief 11.9, ADR-0015).
const REVALIDATE: &str = "no-cache";

/// The built web app. It is read once, when the server starts, because it does not change while the
/// server runs: no request waits for a disk, and no path of a request reaches the file system.
pub struct WebApp {
    /// By path relative to the web folder, with `/`.
    files: HashMap<String, WebFile>,
}

struct WebFile {
    bytes: Bytes,
    modified: SystemTime,
}

impl WebApp {
    /// Reads the files of `folder`, but no hidden ones; nothing when it has no `index.html`. Only for the
    /// start of the server.
    pub fn load(folder: &Path) -> io::Result<Option<Self>> {
        let mut files = HashMap::new();
        if is_file(&folder.join(INDEX)) {
            read_files(folder, "", &mut files)?;
        }
        Ok((!files.is_empty()).then_some(Self { files }))
    }

    /// [`WebApp::load`] of the folder an installation names, if any. The error is for the operator.
    pub(crate) fn load_for_start(folder: Option<&Path>) -> Result<Option<Self>, String> {
        let Some(folder) = folder else {
            return Ok(None);
        };
        Self::load(folder).map_err(|error| {
            let folder = folder.display();
            format!("The web app in {folder} cannot be read: {error}")
        })
    }

    /// The answer to a request that names no route: a file, or the page when the request loads one. Nothing
    /// below the API is a page.
    pub(crate) fn respond(
        &self,
        method: &str,
        path: &str,
        request: &RequestMeta,
    ) -> Option<StreamResponse> {
        let below_api = path.strip_prefix(API_PREFIX);
        let is_api = below_api.is_some_and(|rest| rest.is_empty() || rest.starts_with('/'));
        match method {
            "GET" if !is_api => {
                let file = self.serve(path, request);
                file.or_else(|| self.page(path, request))
            }
            "GET" | "HEAD" => self.serve(path, request),
            _ => None,
        }
    }

    /// The file `path` names (as sent, still escaped), or nothing.
    fn serve(&self, path: &str, request: &RequestMeta) -> Option<StreamResponse> {
        let path = percent_decode_str(path.strip_prefix('/')?)
            .decode_utf8()
            .ok()?;
        self.answer(if path.is_empty() { INDEX } else { &path }, request)
    }

    /// The page, when the request loads one (SPA fallback) rather than an asset. A missing asset, such as
    /// a code-split chunk of an older build, must stay missing, so that the old client notices and reloads
    /// instead of receiving HTML it cannot run (G40).
    fn page(&self, path: &str, request: &RequestMeta) -> Option<StreamResponse> {
        let header = |name| request.values(name).next();
        let is_page = match header("sec-fetch-dest") {
            Some(destination) => destination == "document",
            None => header("accept").is_some_and(|accept| accept.contains("text/html")),
        };
        if !is_page || path.starts_with("/assets/") {
            return None;
        }
        self.answer(INDEX, request)
    }

    fn answer(&self, path: &str, request: &RequestMeta) -> Option<StreamResponse> {
        let file = self.files.get(path)?;
        let header = |name| request.values(name).next();
        let tag = file.tag();
        // A reload that goes past every cache.
        let wants_all = header("cache-control").is_some_and(|cache| cache.contains("no-cache"));
        let is_known = match header("if-none-match") {
            _ if wants_all => false,
            Some(tags) => names_tag(tags, &tag),
            None => header("if-modified-since").is_some_and(|since| file.is_unchanged(since)),
        };
        // `If-Range` may be answered with the whole file.
        let range = header("range").filter(|_| header("if-range").is_none());
        let size = u64::try_from(file.bytes.len()).unwrap_or(u64::MAX);
        let mut response = if is_known {
            StreamResponse::new(304, ResponseBody::Empty)
        } else {
            match parse_range(range, size) {
                RequestedRange::Whole => file.part(200, 0, size),
                RequestedRange::Part(ContentRange { start, end }) => {
                    let part = format!("bytes {start}-{}/{size}", end.saturating_sub(1));
                    file.part(206, start, end).with("content-range", part)
                }
                RequestedRange::Unsatisfiable => StreamResponse::new(416, ResponseBody::Empty)
                    .with("content-range", format!("bytes */{size}")),
            }
        };
        if matches!(response.status, 200 | 206) {
            response.headers.set("content-type", content_type(path));
        }
        for (name, value) in APP_HEADERS {
            response.headers.set(name, *value);
        }
        let is_asset = path.starts_with(ASSETS);
        let cache = if is_asset { IMMUTABLE } else { REVALIDATE };
        let response = response
            .with("accept-ranges", "bytes")
            .with("cache-control", cache)
            .with("etag", tag)
            .with("last-modified", httpdate::fmt_http_date(file.modified));
        Some(response)
    }
}

impl WebFile {
    /// A weak validator of the size and the time, as Node's.
    fn tag(&self) -> String {
        let modified = self.modified.duration_since(UNIX_EPOCH);
        let modified = modified.map_or(0, |since| since.as_millis());
        format!("W/\"{:x}-{modified:x}\"", self.bytes.len())
    }

    /// Whether it did not change after the HTTP date `since`, which has no parts of a second.
    fn is_unchanged(&self, since: &str) -> bool {
        let seconds = |time: SystemTime| time.duration_since(UNIX_EPOCH).ok().map(|t| t.as_secs());
        let since = httpdate::parse_http_date(since).ok().and_then(seconds);
        since.is_some_and(|since| seconds(self.modified).is_none_or(|time| time <= since))
    }

    fn part(&self, status: u16, start: u64, end: u64) -> StreamResponse {
        let position = |at: u64| usize::try_from(at).unwrap_or(usize::MAX);
        let bytes = self.bytes.slice(position(start)..position(end));
        StreamResponse::new(status, ResponseBody::Whole(bytes))
    }
}

/// Whether the `If-None-Match` header `tags` names `tag`.
fn names_tag(tags: &str, tag: &str) -> bool {
    let opaque = |tag: &str| tag.trim().trim_start_matches("W/").to_owned();
    let tag = opaque(tag);
    tags.split(',')
        .any(|named| named.trim() == "*" || opaque(named) == tag)
}

#[expect(clippy::disallowed_methods, reason = "startup reads the web app, once")]
fn read_files(folder: &Path, prefix: &str, files: &mut HashMap<String, WebFile>) -> io::Result<()> {
    for entry in std::fs::read_dir(folder)? {
        let entry = entry?;
        // Vite writes no name that is not Unicode, and a request could not ask for one.
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        // Follows a link.
        let metadata = std::fs::metadata(&path)?;
        if metadata.is_dir() {
            read_files(&path, &format!("{prefix}{name}/"), files)?;
        } else if metadata.is_file() {
            let file = WebFile {
                bytes: std::fs::read(&path)?.into(),
                modified: metadata.modified()?,
            };
            files.insert(format!("{prefix}{name}"), file);
        }
    }
    Ok(())
}

#[expect(clippy::disallowed_methods, reason = "startup reads the web app, once")]
fn is_file(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|metadata| metadata.is_file())
}

impl fmt::Debug for WebApp {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("WebApp");
        fields.field("files", &self.files.len()).finish()
    }
}
