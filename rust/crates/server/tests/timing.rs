//! Counterpart of `apps/server/src/transport/http/routes/file-routes.perf.test.ts`: listings through HTTP,
//! asked of the executable as a browser does. `pnpm test:perf` runs them, after everything else and alone.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    reason = "a test starts the executable and fails with a panic"
)]

use std::fs;
use std::io::{Read as _, Write as _};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use fdash_json::Json;
use tempfile::TempDir;

#[path = "../../adapters/tests/support/empty_files.rs"]
mod empty_files;

use empty_files::empty_files;

/// Brief section 16, M1: 10,000 entries through HTTP.
const MAX_LISTING: Duration = Duration::from_millis(500);
/// Longest time of 100,000 entries relative to reading the folder and each file's data with the
/// standard library, one after the other and in the same run.
const MAX_LISTING_SLOWDOWN: f64 = 4.0;
/// Long enough for a loaded machine; no test waits for it when it passes.
const PATIENCE: Duration = Duration::from_secs(20);

/// The executable with the folder around the test files as its only root, ended with the test.
struct Server {
    process: Child,
    port: u16,
    _state: TempDir,
}

impl Drop for Server {
    fn drop(&mut self) {
        // It may have ended by itself.
        let _ended = self.process.kill().and_then(|()| self.process.wait());
    }
}

impl Server {
    fn start(root: &std::path::Path) -> Self {
        let state = TempDir::new_in(env!("CARGO_TARGET_TMPDIR")).expect("a folder");
        let probe = TcpListener::bind("127.0.0.1:0").expect("a free port");
        let port = probe.local_addr().expect("an address").port();
        drop(probe);
        let process = Command::new(env!("CARGO_BIN_EXE_fdash-server"))
            .env("FDASH_CONFIG", state.path().join("fdash.yaml"))
            .env("FDASH_APP_DIR", state.path())
            .env("FDASH_ROOTS", format!("media={}:ro", root.display()))
            .env("FDASH_HOST", "127.0.0.1")
            .env("FDASH_PORT", port.to_string())
            .env("FDASH_LOG_LEVEL", "warn")
            .stdout(Stdio::null())
            .spawn()
            .expect("it starts");
        let server = Self {
            process,
            port,
            _state: state,
        };
        let begin = Instant::now();
        while TcpStream::connect(("127.0.0.1", port)).is_err() {
            assert!(begin.elapsed() < PATIENCE, "the server does not listen");
            std::thread::sleep(Duration::from_millis(20));
        }
        server
    }

    /// The time until the whole answer is there.
    fn list(&self, count: usize) -> Duration {
        let begin = Instant::now();
        let mut stream = TcpStream::connect(("127.0.0.1", self.port)).expect("a connection");
        let path = format!("/api/v1/fs/list?path=/media/listing-{count}");
        let request =
            format!("GET {path} HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n");
        stream.write_all(request.as_bytes()).expect("a request");
        let mut answer = String::new();
        stream.read_to_string(&mut answer).expect("an answer");
        let time = begin.elapsed();
        let (head, body) = answer.split_once("\r\n\r\n").expect("a head");
        assert!(head.starts_with("HTTP/1.1 200"), "{head}");
        let listing = Json::parse(body).expect("JSON");
        let entries = listing.as_object().and_then(|body| body.get("entries"));
        assert!(matches!(entries, Some(Json::List(entries)) if entries.len() == count));
        time
    }
}

#[test]
#[ignore = "a timing test: `pnpm test:perf` runs it alone"]
fn lists_10_000_entries_through_http_in_under_500_ms() {
    let folder = empty_files(10_000);
    let server = Server::start(folder.parent().expect("a folder"));
    let mut times = [(); 5].map(|()| server.list(10_000));
    times.sort();
    eprintln!("10,000 entries through HTTP: {times:.1?}");
    assert!(times[2] < MAX_LISTING, "{times:.1?}");
}

#[test]
#[ignore = "a timing test: `pnpm test:perf` runs it alone"]
fn lists_100_000_entries_nearly_as_fast_as_reading_the_folder() {
    let folder = empty_files(100_000);
    let server = Server::start(folder.parent().expect("a folder"));
    let bare = || {
        let begin = Instant::now();
        let files = fs::read_dir(&folder).expect("the folder");
        let sizes = files.map(|file| {
            let path = file.expect("a file").path();
            fs::symlink_metadata(path).expect("its data").len()
        });
        assert_eq!(sizes.sum::<u64>(), 0);
        begin.elapsed()
    };
    let times = (0..3).map(|_| (bare(), server.list(100_000)));
    let fastest = times.reduce(|(a, b), (c, d)| (a.min(c), b.min(d)));
    let (bare, http) = fastest.expect("a run");
    let slowdown = http.as_secs_f64() / bare.as_secs_f64();
    let measured = format!("HTTP {http:.1?}, bare {bare:.1?}: {slowdown:.2} times");
    eprintln!("100,000 entries: {measured}");
    assert!(slowdown < MAX_LISTING_SLOWDOWN, "{measured}");
}
