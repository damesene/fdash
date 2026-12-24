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
use std::time::{Duration, Instant};

use client::{Answer, Connection, PATIENCE, request};
use fdash_adapters::server::{SqliteDatabase, SqliteJobRepository};
use fdash_application::ports::{JobRepository as _, RecordedStepPageRequest};
use fdash_domain::{JobId, JobStatus, RecordedOutcome};
use fdash_json::Json;
use tokio::net::TcpStream;
use tokio::time::sleep;

const FILES: usize = 3000;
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
            .env("FDASH_LOG_LEVEL", "error")
            // Until the worker of this executable can run a plan.
            .env(
                "FDASH_WORKER_ENTRY",
                concat!(
                    env!("CARGO_MANIFEST_DIR"),
                    "/../../../apps/worker/dist/main.js"
                ),
            )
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
    let root = media.display();
    let roots = format!("roots:\n  - id: media\n    path: '{root}'\n    writable: true\n");
    fs::write(folder.path().join("fdash.yaml"), roots).unwrap();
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
    let restart = r#"{"mode":"now"}"#;
    server.post("/api/v1/system/restart", restart).await;
    assert_eq!(server.exit_code().await, Some(RESTART));

    let moved = count(&to);
    assert!(moved < FILES, "the job ended before it was stopped");
    let database = SqliteDatabase::open(&folder.path().join("fdash.db")).unwrap();
    let jobs = SqliteJobRepository::new(database.into());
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
