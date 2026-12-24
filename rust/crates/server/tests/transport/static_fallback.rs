//! Counterpart of `apps/server/src/transport/http/static-fallback.test.ts`.

use std::fs;

use fdash_server::{HttpOptions, WebApp};
use tempfile::TempDir;

use crate::support::server::TestServer;

const PAGE: &str = "<!doctype html><title>fdash</title>";
const DOCUMENT: (&str, &str) = ("sec-fetch-dest", "document");

fn web_folder() -> TempDir {
    let folder = tempfile::tempdir().unwrap();
    fs::create_dir(folder.path().join("assets")).unwrap();
    for (name, text) in [
        ("index.html", PAGE),
        ("assets/app-1.js", "export {};"),
        ("sw.js", "self.addEventListener('fetch', () => {});"),
        ("manifest.webmanifest", r#"{"name":"fdash"}"#),
        (".hidden", "secret"),
    ] {
        fs::write(folder.path().join(name), text).unwrap();
    }
    folder
}

async fn server() -> TestServer {
    let folder = web_folder();
    let web = WebApp::load(folder.path()).unwrap();
    assert!(web.is_some());
    TestServer::start(HttpOptions {
        web,
        ..HttpOptions::default()
    })
    .await
}

#[test]
fn a_folder_without_a_page_is_no_web_app() {
    let folder = tempfile::tempdir().unwrap();
    assert!(WebApp::load(folder.path()).unwrap().is_none());
    assert!(
        WebApp::load(&folder.path().join("missing"))
            .unwrap()
            .is_none()
    );
}

#[tokio::test]
async fn answers_page_navigations_to_any_path_with_the_page() {
    let server = server().await;
    let page = server.send("GET", "/media/Movies", &[DOCUMENT]).await;
    assert_eq!((page.status, page.text()), (200, PAGE));
    assert_eq!(
        page.header("content-type"),
        Some("text/html; charset=utf-8")
    );
    let accept = ("accept", "text/html,*/*");
    assert_eq!(
        server.send("GET", "/media/v1.0", &[accept]).await.status,
        200
    );
    // The API is never a page.
    assert_eq!(
        server.send("GET", "/api/v1/nope", &[DOCUMENT]).await.status,
        404
    );
}

#[tokio::test]
async fn answers_a_missing_asset_with_404() {
    let server = server().await;
    assert_eq!(server.get("/assets/app-1.js").await.status, 200);
    let script = ("sec-fetch-dest", "script");
    let accept = ("accept", "text/html");
    for (path, header) in [
        ("/assets/app-0.js", script),
        ("/assets/app-0.js", accept),
        ("/logo.svg", ("accept", "*/*")),
        ("/.hidden", script),
        ("/%2E%2E/secret.txt", script),
        ("/assets/", script),
    ] {
        let missing = server.send("GET", path, &[header]).await;
        assert_eq!(
            (missing.status, missing.code().as_str()),
            (404, "NOT_FOUND"),
            "{path}"
        );
    }
}

#[tokio::test]
async fn no_cache_keeps_what_may_change_and_every_cache_the_hashed_assets() {
    let server = server().await;
    for path in ["/", "/index.html", "/sw.js", "/manifest.webmanifest"] {
        let answer = server.get(path).await;
        assert_eq!(answer.status, 200, "{path}");
        assert_eq!(answer.header("cache-control"), Some("no-cache"), "{path}");
    }
    let page = server.send("GET", "/media/Movies", &[DOCUMENT]).await;
    assert_eq!(page.header("cache-control"), Some("no-cache"));
    let worker = server.get("/sw.js").await;
    assert_eq!(
        worker.header("content-type"),
        Some("text/javascript; charset=utf-8")
    );
    let manifest = server.get("/manifest.webmanifest").await;
    assert_eq!(
        manifest.header("content-type"),
        Some("application/manifest+json")
    );
    let asset = server.get("/assets/app-1.js").await;
    let immutable = "public, max-age=31536000, immutable";
    assert_eq!(asset.header("cache-control"), Some(immutable));
}

/// Brief 12.
#[tokio::test]
async fn files_have_the_policy_of_the_app_and_other_answers_one_that_allows_nothing() {
    let server = server().await;
    for path in [
        "/",
        "/index.html",
        "/assets/app-1.js",
        "/sw.js",
        "/manifest.webmanifest",
        "/x",
    ] {
        let file = server.send("GET", path, &[DOCUMENT]).await;
        let policy = file.header("content-security-policy").unwrap();
        assert!(policy.starts_with("default-src 'self'"), "{path}");
        assert_eq!(file.header("x-content-type-options"), Some("nosniff"));
    }
    for path in ["/api/v1/health", "/api/v1/nothing", "/assets/app-0.js"] {
        let answer = server.get(path).await;
        let policy = answer.header("content-security-policy").unwrap();
        assert!(policy.starts_with("default-src 'none'"), "{path}");
    }
}

#[tokio::test]
async fn answers_a_known_version_with_304_and_a_range_with_its_part() {
    let server = server().await;
    let path = "/assets/app-1.js";
    let whole = server.get(path).await;
    let tag = whole.header("etag").unwrap();
    let modified = whole.header("last-modified").unwrap();
    for (name, value, status) in [
        ("if-none-match", tag, 304),
        ("if-none-match", "\"x\", *", 304),
        ("if-none-match", "\"x\"", 200),
        ("if-modified-since", modified, 304),
        ("if-modified-since", "Thu, 01 Jan 1970 00:00:00 GMT", 200),
        ("if-modified-since", "yesterday", 200),
    ] {
        let answer = server.send("GET", path, &[(name, value)]).await;
        assert_eq!(answer.status, status, "{name}: {value}");
        assert_eq!(answer.header("etag"), Some(tag));
    }
    let reload = [("if-none-match", tag), ("cache-control", "no-cache")];
    assert_eq!(server.send("GET", path, &reload).await.status, 200);
    let part = server.send("GET", path, &[("range", "bytes=2-4")]).await;
    assert_eq!((part.status, part.text()), (206, "por"));
    assert_eq!(part.header("content-range"), Some("bytes 2-4/10"));
    let outside = server.send("GET", path, &[("range", "bytes=10-")]).await;
    assert_eq!(outside.status, 416);
    assert_eq!(outside.header("content-range"), Some("bytes */10"));
}
