//! Counterpart of `apps/server/src/transport/http/create-http-server.test.ts`. The cases that need use
//! cases with stored state are in the conformance suite.

use std::time::Duration;

use fdash_application::ports::LogLevel;
use fdash_contracts::API_VERSION;
use fdash_json::Json;
use fdash_server::HttpOptions;

use crate::support::client::request;
use crate::support::server::TestServer;

const CSRF: (&str, &str) = ("x-fdash", "1");
const JSON: (&str, &str) = ("content-type", "application/json");
const DRAFTS: &str = "/api/v1/jobs/drafts";

async fn server() -> TestServer {
    TestServer::start(HttpOptions::default()).await
}

#[tokio::test]
async fn names_the_api_and_build_version_in_every_answer() {
    let server = server().await;
    for target in ["/api/v1/health", "/api/v1/nope", "/api/v1/plans/%zz", "/"] {
        let answer = server.get(target).await;
        assert_eq!(answer.header("x-fdash-api-version"), Some(API_VERSION));
        assert_eq!(answer.header("x-fdash-build"), Some("1.2.3"), "{target}");
        let policy = answer.header("content-security-policy").unwrap();
        assert!(policy.starts_with("default-src 'none'"), "{target}");
    }
}

#[tokio::test]
async fn answers_get_and_head_and_nothing_for_other_methods() {
    let server = server().await;
    let health = server.get("/api/v1/health").await;
    assert_eq!(health.status, 200);
    assert_eq!(health.text(), r#"{"status":"ok","version":"1.2.3"}"#);
    let head = server.send("HEAD", "/api/v1/health", &[]).await;
    let length = health.body.len().to_string();
    assert_eq!(
        (head.status, head.header("content-length")),
        (200, Some(&*length))
    );
    for (method, target) in [
        ("GET", "/api/v1/nope?x=1"),
        ("OPTIONS", "/api/v1/health"),
        ("PUT", "/api/v1/health"),
        ("GET", "/api/v1/health/"),
    ] {
        let missing = server.send(method, target, &[CSRF]).await;
        assert_eq!(
            (missing.status, missing.code().as_str()),
            (404, "NOT_FOUND")
        );
        assert!(
            missing
                .text()
                .contains(&format!("No route {method} {target}"))
        );
    }
}

#[tokio::test]
async fn resolves_the_identity_for_every_request() {
    let server = server().await;
    let me = server.get("/api/v1/me").await;
    let limits = r#""limits":{"maxUploadFileBytes":1048576}"#;
    let expected = format!(r#"{{"id":"owner","displayName":"Owner",{limits}}}"#);
    assert_eq!(me.text(), expected);
    let bob = ("x-test-user", "bob");
    let answer = server.send("GET", "/api/v1/me", &[bob]).await;
    assert!(answer.text().starts_with(r#"{"id":"bob""#));
    // Every value of a repeated header reaches the provider.
    let alice = ("x-test-user", "alice");
    assert_eq!(
        server.send("GET", "/api/v1/me", &[alice, bob]).await.status,
        403
    );
}

#[tokio::test]
async fn answers_the_health_check_without_an_identity() {
    let server = TestServer::start_for(None, HttpOptions::default()).await;
    assert_eq!(server.get("/api/v1/me").await.status, 403);
    assert_eq!(server.get("/api/v1/health").await.status, 200);
}

#[tokio::test]
async fn decodes_the_query_strictly() {
    let server = server().await;
    let plus = server.get("/api/v1/paths/parse?path=/media/a+b").await;
    assert!(
        plus.status == 404 || plus.text().contains("a+b"),
        "{}",
        plus.text()
    );
    for query in ["a=1&a=2", "a=%ff"] {
        let refused = server.get(&format!("/api/v1/health?{query}")).await;
        assert_eq!(refused.status, 400);
        assert!(refused.text().contains("Malformed query string"));
    }
}

#[tokio::test]
async fn checks_every_changing_request_whatever_its_target() {
    let server = server().await;
    let foreign = ("origin", "https://evil.example");
    for target in [
        DRAFTS,
        "/api/v1/nope",
        "http://files.local/api/v1/nope",
        "/%61pi/v1/x",
        "/",
    ] {
        for headers in [&[][..], &[CSRF, foreign], &[CSRF, ("origin", "null")]] {
            let refused = server.send("POST", target, headers).await;
            let found = (refused.status, refused.code());
            assert_eq!(found, (403, "PERMISSION_DENIED".to_owned()), "{target}");
        }
    }
    let records = server.core.logger.records.all();
    let named = records.iter().any(|record| {
        let details = record.fields.get("details").and_then(Json::as_object);
        let expected = details.and_then(|details| details.get("expected"));
        record.level == LogLevel::Warn && expected == Some(&Json::from("files.local"))
    });
    assert!(named, "the log names both origins");
}

#[tokio::test]
async fn compares_with_the_public_url_when_it_is_set() {
    let server = TestServer::start(HttpOptions {
        public_url: Some("https://files.example.org".into()),
        ..HttpOptions::default()
    })
    .await;
    let post = async |origin| {
        let headers = [CSRF, ("origin", origin)];
        server.send("POST", "/api/v1/nope", &headers).await.status
    };
    assert_eq!(post("https://files.example.org").await, 404);
    assert_eq!(post("https://files.local").await, 403);
    assert_eq!(post("http://files.example.org").await, 403);
}

#[tokio::test]
async fn refuses_a_body_that_is_not_the_json_of_the_contract() {
    let server = server().await;
    let xml = ("content-type", "text/xml");
    for (content_type, body) in [(JSON, "{not json"), (xml, "{}")] {
        let refused = server
            .send_body("POST", DRAFTS, &[CSRF, content_type], body)
            .await;
        assert_eq!(
            (refused.status, refused.code().as_str()),
            (400, "VALIDATION_ERROR")
        );
        assert!(refused.text().contains("Malformed request"));
    }
    let wrong = r#"{"kind":42,"sources":[{"rootId":"media","segments":["a"]}]}"#;
    let refused = server.send_body("POST", DRAFTS, &[CSRF, JSON], wrong).await;
    assert_eq!(refused.status, 400);
    assert!(
        refused.text().contains(r#""issues":[{"path":"kind""#),
        "{}",
        refused.text()
    );
}

#[tokio::test]
async fn needs_a_revision_as_if_match() {
    let server = server().await;
    let settings = async |headers: &[_]| {
        let headers = [&[CSRF, JSON], headers].concat();
        let answer = server
            .send_body("PATCH", "/api/v1/me/settings", &headers, "{}")
            .await;
        (answer.status, answer.text().to_owned())
    };
    let (status, body) = settings(&[]).await;
    assert_eq!(status, 400);
    assert!(body.contains(r#""reason":"ifMatchRequired""#), "{body}");
    assert_eq!(settings(&[("if-match", "0")]).await.0, 400);
    let twice = [("if-match", "\"0\""), ("if-match", "\"0\"")];
    assert_eq!(settings(&twice).await.0, 400);
}

/// A refused body is read to its end, so the client gets its answer and may send the next request.
#[tokio::test]
async fn a_connection_survives_a_refused_body_and_ends_with_an_endless_one() {
    let server = server().await;
    let mut connection = server.connect().await;
    let body = "x".repeat(600_000);
    let refused = connection.send(&request("POST", DRAFTS, &[], &body)).await;
    assert_eq!(refused.status, 403);
    let next = connection
        .send(&request("GET", "/api/v1/health", &[], ""))
        .await;
    assert_eq!(next.status, 200);

    let announced = [("content-length", "100000000")];
    let endless = request("POST", DRAFTS, &announced, "");
    assert_eq!(connection.send(&endless).await.status, 403);
    // A write fails once the server has closed the connection.
    let piece = vec![b'x'; 64 * 1024];
    let mut written = 0;
    while written < 90_000_000 && connection.try_write(&piece).await {
        written += piece.len();
    }
    assert!(written < 90_000_000, "the server reads an endless body");
}

#[tokio::test]
async fn ends_when_it_is_asked_to_and_closes_waiting_connections() {
    let mut server = server().await;
    let mut waiting = server.connect().await;
    let health = request("GET", "/api/v1/health", &[], "");
    assert_eq!(waiting.send(&health).await.status, 200);
    server.stop();
    assert!(waiting.is_closed().await);
    assert!(server.ended().await);
}

#[tokio::test]
async fn closes_a_connection_that_waits_for_too_long() {
    let limit = Duration::from_millis(100);
    let long = Duration::from_secs(3600);
    for (headers_timeout, keep_alive_timeout, answered) in [(limit, long, 0), (long, limit, 1)] {
        let server = TestServer::start(HttpOptions {
            headers_timeout,
            keep_alive_timeout,
            ..HttpOptions::default()
        })
        .await;
        let mut waiting = server.connect().await;
        for _ in 0..answered {
            let health = request("GET", "/api/v1/health", &[], "");
            assert_eq!(waiting.send(&health).await.status, 200);
        }
        assert!(waiting.is_closed().await);
    }
}
