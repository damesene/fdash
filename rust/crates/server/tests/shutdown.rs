//! Counterpart of `apps/server/src/composition/start-core.process.test.ts`: the whole server, with its
//! workers, is told to end while a job runs.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    clippy::unwrap_used,
    reason = "tests start processes and end where their own setup is wrong"
)]

#[expect(dead_code, reason = "this test needs only a part of the client")]
#[path = "support/client.rs"]
mod client;

use std::fs;
use std::net::{Ipv4Addr, SocketAddr, TcpListener};
use std::path::Path;
use std::process::{Child, Command};
use std::sync::Arc;
use std::time::{Duration, Instant};

use client::{Answer, Connection, PATIENCE, request};
use fdash_adapters::server::{SqliteDatabase, SqliteJobRepository};
use fdash_application::ports::{JobRepository as _, RecordedStepPageRequest};
use fdash_application::testing::RecordingLogger;
use fdash_domain::{JobId, JobStatus, RecordedOutcome};
use fdash_json::Json;
use tempfile::TempDir;
use tokio::net::TcpStream;
use tokio::time::sleep;

const FILES: usize = 3000;
/// More than the buffers of a connection hold, so a download nobody reads does not end.
const LARGE_FILE: u64 = 256 * 1024 * 1024;
/// How long the server waits for running requests at its end (`TRANSPORT_GRACE`).
const REQUEST_LIMIT: Duration = Duration::from_secs(5);
/// What the server logs, in the folder of the test.
const LOG: &str = "server.log";
/// The exit code that asks the supervisor for another start (brief 8.4).
const RESTART: i32 = 75;

/// The server as a process; it never outlives the test.
struct Server {
    process: Child,
    address: SocketAddr,
}

impl Drop for Server {
    fn drop(&mut self) {
        // It has ended when the test passed.
        drop(self.process.kill());
        drop(self.process.wait());
    }
}

impl Server {
    async fn start(folder: &Path) -> Self {
        let free = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = free.local_addr().unwrap();
        drop(free);
        let mut command = Command::new(env!("CARGO_BIN_EXE_fdash-server"));
        let process = command
            .env("FDASH_CONFIG", folder.join("fdash.yaml"))
            .env("FDASH_APP_DIR", folder)
            .env("FDASH_HOST", address.ip().to_string())
            .env("FDASH_PORT", address.port().to_string())
            .env("FDASH_LOG_LEVEL", "info")
            .stdout(fs::File::create(folder.join(LOG)).unwrap())
            .spawn()
            .unwrap();
        let mut server = Self { process, address };
        let start = Instant::now();
        while TcpStream::connect(address).await.is_err() {
            let ended = server.process.try_wait().unwrap();
            assert_eq!(ended, None, "the server ended");
            assert!(start.elapsed() < PATIENCE, "the server does not listen");
            sleep(Duration::from_millis(10)).await;
        }
        server
    }

    async fn post(&self, path: &str, body: &str) -> Answer {
        let headers = [("content-type", "application/json"), ("x-fdash", "1")];
        let mut connection = Connection::open(self.address).await;
        let request = request("POST", path, &headers, body);
        let answer = connection.send(&request).await;
        assert_eq!(answer.status, 200, "{}", answer.text());
        answer
    }

    /// Asks for the end of the server as a restart does.
    async fn restart(&self) {
        let restart = r#"{"mode":"now"}"#;
        self.post("/api/v1/system/restart", restart).await;
    }

    /// Begins a download and reads only the head of its answer.
    async fn begin_download(&self) -> Connection {
        let mut connection = Connection::open(self.address).await;
        let target = "/api/v1/fs/content?path=%2Fmedia%2Flarge";
        connection
            .write(request("GET", target, &[], "").as_bytes())
            .await;
        assert_eq!(connection.head().await.status, 200);
        connection
    }

    async fn exit_code(&mut self) -> Option<i32> {
        let start = Instant::now();
        loop {
            if let Some(status) = self.process.try_wait().unwrap() {
                return status.code();
            }
            assert!(start.elapsed() < PATIENCE, "the server does not end");
            sleep(Duration::from_millis(10)).await;
        }
    }
}

fn id_of(answer: &Answer) -> String {
    let body = Json::parse(answer.text()).unwrap();
    let id = body.as_object().and_then(|body| body.get("id"));
    let id = id.and_then(Json::as_text).unwrap();
    id.to_string_lossy().into_owned()
}

fn count(folder: &Path) -> usize {
    fs::read_dir(folder).unwrap().count()
}

/// Makes `media` the one root.
fn configure(folder: &Path) {
    let root = folder.join("media");
    let root = root.display();
    let roots = format!("roots:\n  - id: media\n    path: '{root}'\n    writable: true\n");
    fs::write(folder.join("fdash.yaml"), roots).unwrap();
}

/// A configured folder whose root holds the file `large`.
fn folder_with_large_file() -> TempDir {
    let folder = tempfile::tempdir().unwrap();
    let media = folder.path().join("media");
    fs::create_dir(&media).unwrap();
    let file = fs::File::create(media.join("large")).unwrap();
    file.set_len(LARGE_FILE).unwrap();
    configure(folder.path());
    folder
}

#[tokio::test]
async fn a_running_job_is_stopped_and_all_its_finished_steps_are_saved() {
    let folder = tempfile::tempdir().unwrap();
    let media = folder.path().join("media");
    let (from, to) = (media.join("in"), media.join("out"));
    fs::create_dir_all(&from).unwrap();
    fs::create_dir(&to).unwrap();
    for file in 0..FILES {
        fs::write(from.join(file.to_string()), "x").unwrap();
    }
    configure(folder.path());
    let mut server = Server::start(folder.path()).await;

    let sources: Vec<_> = (0..FILES)
        .map(|file| format!(r#"{{"rootId":"media","segments":["in","{file}"]}}"#))
        .collect();
    let transfer = format!(
        r#"{{"kind":"move","sources":[{}],"targetDir":{{"rootId":"media","segments":["out"]}},"conflictPolicy":"ask"}}"#,
        sources.join(",")
    );
    let plan = id_of(&server.post("/api/v1/plans/transfer", &transfer).await);
    let submitted = format!(r#"{{"planId":"{plan}"}}"#);
    let job = JobId::parse(&id_of(&server.post("/api/v1/jobs", &submitted).await)).unwrap();
    let start = Instant::now();
    while count(&to) < 200 {
        assert!(start.elapsed() < PATIENCE, "the job does not run");
        sleep(Duration::from_millis(5)).await;
    }
    server.restart().await;
    assert_eq!(server.exit_code().await, Some(RESTART));

    let moved = count(&to);
    assert!(moved < FILES, "the job ended before it was stopped");
    let database = SqliteDatabase::open(&folder.path().join("fdash.db")).unwrap();
    let jobs = SqliteJobRepository::new(database.into(), Arc::new(RecordingLogger::default()));
    let stopped = jobs.get(&job).await.unwrap();
    assert_eq!(stopped.status, JobStatus::Interrupted);
    let page = RecordedStepPageRequest {
        after: None,
        limit: FILES,
    };
    let recorded = jobs.recorded_steps(&job, page).await.unwrap().steps;
    // The rest had only been announced.
    let done = recorded
        .iter()
        .filter(|step| step.outcome == RecordedOutcome::Done);
    assert_eq!(done.count(), moved);
}

#[tokio::test]
async fn a_request_that_does_not_end_is_cut_off_after_its_limit() {
    let folder = folder_with_large_file();
    let mut server = Server::start(folder.path()).await;
    let download = server.begin_download().await;
    let start = Instant::now();
    server.restart().await;
    assert_eq!(server.exit_code().await, Some(RESTART));
    assert!(start.elapsed() >= REQUEST_LIMIT, "{:?}", start.elapsed());
    let log = fs::read_to_string(folder.path().join(LOG)).unwrap();
    assert!(
        log.contains("Requests were cut off by the shutdown"),
        "{log}"
    );
    drop(download);
}

/// Windows has no signal another process can send to one without a console.
#[cfg(unix)]
#[tokio::test]
async fn a_second_signal_ends_the_server_at_once() {
    let folder = folder_with_large_file();
    let mut server = Server::start(folder.path()).await;
    let download = server.begin_download().await;
    let terminate = || {
        let command = format!("kill -TERM {}", server.process.id());
        let sent = Command::new("sh").args(["-c", &command]).status().unwrap();
        assert!(sent.success());
    };
    let start = Instant::now();
    terminate();
    let log = || fs::read_to_string(folder.path().join(LOG)).unwrap();
    while !log().contains("Shutting down") {
        assert!(start.elapsed() < PATIENCE, "{}", log());
        sleep(Duration::from_millis(5)).await;
    }
    terminate();
    assert_eq!(server.exit_code().await, Some(1));
    assert!(start.elapsed() < REQUEST_LIMIT, "{:?}", start.elapsed());
    drop(download);
}
