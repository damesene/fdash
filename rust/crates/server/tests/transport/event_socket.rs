//! Counterpart of `apps/server/src/transport/ws/register-event-socket.test.ts`.

use std::sync::Arc;
use std::time::Duration;

use fdash_application::CoreEvent;
use fdash_application::testing::HeldIdentityProvider;
use fdash_contracts::API_VERSION;
use fdash_domain::{JobId, UserId};
use fdash_server::HttpOptions;
use tokio::time::{Instant, sleep};

use crate::support::client::{Connection, PATIENCE, request};
use crate::support::server::TestServer;

const EVENTS: &str = "/api/v1/events";
const HELLO: &str = r#"{"type":"hello","apiVersion":"1.0.0"}"#;
const UPGRADE: [(&str, &str); 4] = [
    ("upgrade", "websocket"),
    ("connection", "Upgrade"),
    ("sec-websocket-version", "13"),
    ("sec-websocket-key", "dGhlIHNhbXBsZSBub25jZQ=="),
];
const TEXT: u8 = 1;
const BINARY: u8 = 2;
const CLOSE: u8 = 8;
const PING: u8 = 9;
const PONG: u8 = 10;

/// A WebSocket client that sees the raw frames.
struct Socket(Connection);

impl Socket {
    async fn open(server: &TestServer) -> Self {
        let origin = ("origin", "http://files.local");
        let mut connection = server.connect().await;
        let upgrade = request("GET", EVENTS, &[&UPGRADE[..], &[origin]].concat(), "");
        connection.write(upgrade.as_bytes()).await;
        assert_eq!(connection.head().await.status, 101);
        Self(connection)
    }

    async fn greeted(server: &TestServer) -> Self {
        let mut socket = Self::open(server).await;
        socket.send(TEXT, HELLO.as_bytes()).await;
        assert!(socket.text().await.contains(r#""type":"welcome""#));
        socket
    }

    async fn send(&mut self, kind: u8, payload: &[u8]) {
        self.0.write(&Self::frame(kind, payload)).await;
    }

    /// A frame, masked with zeros: a mask must be there, not secret.
    fn frame(kind: u8, payload: &[u8]) -> Vec<u8> {
        let mut frame = vec![0x80 | kind];
        match u16::try_from(payload.len()).unwrap_or(u16::MAX) {
            length @ 0..126 => frame.push(0x80 | u8::try_from(length).unwrap()),
            u16::MAX => {
                frame.push(0xff);
                frame.extend_from_slice(&(payload.len() as u64).to_be_bytes());
            }
            length => {
                frame.push(0xfe);
                frame.extend_from_slice(&length.to_be_bytes());
            }
        }
        frame.extend_from_slice(&[0; 4]);
        frame.extend_from_slice(payload);
        frame
    }

    /// The next frame: its kind and its payload; nothing at the end of the connection.
    async fn next(&mut self) -> Option<(u8, Vec<u8>)> {
        let head = self.0.take(2).await?;
        let length = match head[1] {
            126 => {
                let length = self.0.take(2).await?;
                usize::from(u16::from_be_bytes([length[0], length[1]]))
            }
            length => usize::from(length),
        };
        Some((head[0] & 0x0f, self.0.take(length).await?))
    }

    async fn text(&mut self) -> String {
        let (kind, payload) = self.next().await.unwrap();
        assert_eq!(kind, TEXT);
        String::from_utf8(payload).unwrap()
    }

    /// The code of the close frame, after whatever comes before it; nothing without a code.
    async fn close_code(&mut self) -> Option<u16> {
        loop {
            let (kind, payload) = self.next().await.expect("a close frame");
            if kind == CLOSE {
                return payload
                    .first_chunk::<2>()
                    .map(|code| u16::from_be_bytes(*code));
            }
        }
    }
}

async fn server() -> TestServer {
    TestServer::start(HttpOptions::default()).await
}

fn removed(id: &str, owner: &str) -> CoreEvent {
    CoreEvent::JobRemoved {
        job_id: JobId::parse(id).unwrap(),
        owner_id: UserId::parse(owner).unwrap(),
    }
}

async fn until(condition: impl Fn() -> bool) {
    let end = Instant::now() + PATIENCE;
    while !condition() {
        assert!(Instant::now() < end, "the condition comes true in time");
        sleep(Duration::from_millis(5)).await;
    }
}

/// G23.
#[tokio::test]
async fn answers_hello_with_welcome_and_sends_the_events_of_its_user() {
    let server = server().await;
    let mut socket = Socket::open(&server).await;
    socket.send(TEXT, HELLO.as_bytes()).await;
    let payload = format!(
        r#"{{"apiVersion":"{API_VERSION}","build":"1.2.3","startId":"start-1","resumed":false}}"#
    );
    let welcome = format!(r#"{{"type":"welcome","version":1,"seq":0,"payload":{payload}}}"#);
    assert_eq!(socket.text().await, welcome);
    server.events.publish(&removed("theirs", "other"));
    server.events.publish(&removed("mine", "owner"));
    let expected = r#"{"type":"job.removed","version":1,"seq":1,"payload":{"id":"mine"}}"#;
    assert_eq!(socket.text().await, expected);
}

/// Even of a client that does not wait for the upgrade: what it says is read once the caller is known.
#[tokio::test]
async fn what_follows_the_upgrade_waits_for_a_slow_identity() {
    let identity = Arc::new(HeldIdentityProvider::default());
    let provider = Arc::clone(&identity) as _;
    let server = TestServer::start_with(provider, HttpOptions::default()).await;
    let origin = ("origin", "http://files.local");
    let upgrade = request("GET", EVENTS, &[&UPGRADE[..], &[origin]].concat(), "");
    for message in [HELLO, "not json"] {
        let mut connection = server.connect().await;
        let early = [upgrade.as_bytes(), &Socket::frame(TEXT, message.as_bytes())].concat();
        connection.write(&early).await;
        identity.asked().await;
        identity.answer();
        assert_eq!(connection.head().await.status, 101);
        let mut socket = Socket(connection);
        if message == HELLO {
            assert!(socket.text().await.contains(r#""type":"welcome""#));
        } else {
            assert_eq!(socket.close_code().await, Some(1008));
        }
    }
}

#[tokio::test]
async fn closes_a_connection_that_breaks_the_protocol_and_stops_its_events() {
    let server = server().await;
    let too_long = " ".repeat(64 * 1024 + 1);
    for (kind, message, code) in [
        (TEXT, r#"{"type":"mounts.inUse","paths":[]}"#, 1008),
        (TEXT, "{not json", 1008),
        (BINARY, HELLO, 1008),
        (TEXT, &too_long, 1009),
    ] {
        let mut socket = Socket::open(&server).await;
        socket.send(kind, message.as_bytes()).await;
        assert_eq!(socket.close_code().await, Some(code));
    }
    let mut twice = Socket::greeted(&server).await;
    assert_eq!(server.events.listeners(), 1);
    twice.send(TEXT, HELLO.as_bytes()).await;
    assert_eq!(twice.close_code().await, Some(1008));
    until(|| server.events.listeners() == 0).await;
}

#[tokio::test]
async fn closes_a_connection_that_says_nothing() {
    let server = TestServer::start(HttpOptions {
        hello_timeout: Duration::from_millis(50),
        ..HttpOptions::default()
    })
    .await;
    let mut silent = Socket::open(&server).await;
    assert_eq!(silent.close_code().await, Some(1008));
}

#[tokio::test]
async fn ends_a_connection_that_misses_a_pong() {
    let server = TestServer::start(HttpOptions {
        ping_interval: Duration::from_millis(200),
        ..HttpOptions::default()
    })
    .await;
    let mut socket = Socket::greeted(&server).await;
    for _ in 0..3 {
        assert_eq!(socket.next().await, Some((PING, Vec::new())));
        socket.send(PONG, &[]).await;
    }
    assert_eq!(socket.next().await, Some((PING, Vec::new())));
    assert_eq!(socket.next().await, None);
    until(|| server.events.listeners() == 0).await;
}

/// The limits of waiting HTTP connections are not those of an upgraded one.
#[tokio::test]
async fn keeps_a_connection_longer_than_one_may_wait_for_a_request() {
    let server = TestServer::start(HttpOptions {
        ping_interval: Duration::from_millis(200),
        headers_timeout: Duration::from_millis(100),
        keep_alive_timeout: Duration::from_millis(100),
        ..HttpOptions::default()
    })
    .await;
    let mut socket = Socket::greeted(&server).await;
    // The pings are the clock: two of them are further apart than the limits.
    for _ in 0..3 {
        assert_eq!(socket.next().await, Some((PING, Vec::new())));
        socket.send(PONG, &[]).await;
    }
    server.events.publish(&removed("mine", "owner"));
    assert!(socket.text().await.contains("job.removed"));
}

#[tokio::test]
async fn closes_a_connection_that_stops_reading_instead_of_keeping_everything_for_it() {
    let server = server().await;
    let mut socket = Socket::greeted(&server).await;
    // The client reads nothing: the buffers of the system fill, then those of the server.
    let id = "x".repeat(64);
    for _ in 0..1000 {
        if server.events.listeners() == 0 {
            break;
        }
        for _ in 0..1000 {
            server.events.publish(&removed(&id, "owner"));
        }
        sleep(Duration::from_millis(1)).await;
    }
    until(|| server.events.listeners() == 0).await;
    // The close frame follows what was kept.
    assert_eq!(socket.close_code().await, Some(1013));
}

#[tokio::test]
async fn closes_its_connections_when_the_server_ends() {
    let mut server = server().await;
    let mut socket = Socket::greeted(&server).await;
    server.stop();
    assert_eq!(socket.close_code().await, None);
    until(|| server.events.listeners() == 0).await;
    assert!(server.ended().await);
}

#[tokio::test]
async fn refuses_another_origin_and_a_request_that_is_no_upgrade() {
    let server = server().await;
    let foreign = [&UPGRADE[..], &[("origin", "https://evil.example")]].concat();
    assert_eq!(server.send("GET", EVENTS, &foreign).await.status, 403);
    let plain = server.get(EVENTS).await;
    assert_eq!(
        (plain.status, plain.code().as_str()),
        (400, "VALIDATION_ERROR")
    );
    assert!(
        plain
            .text()
            .contains("This endpoint needs a WebSocket upgrade")
    );
    assert_eq!(server.events.listeners(), 0);
}
