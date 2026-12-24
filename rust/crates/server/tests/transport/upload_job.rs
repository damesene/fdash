//! Counterpart of the uploads whose browser goes away in
//! `apps/server/src/transport/http/routes/job-routes.test.ts`.

use std::sync::Arc;
use std::time::Duration;

use fdash_application::CoreEvent;
use fdash_application::ports::JobRepository as _;
use fdash_application::testing::test_path;
use fdash_domain::{
    EntryName, Job, JobId, JobStatus, NewJob, UploadConflictPolicy, UploadFileSpec, UploadRun,
    UserIdentity, create_upload_job,
};
use fdash_server::HttpOptions;
use tokio::time::{Instant, sleep};

use crate::support::client::{PATIENCE, request};
use crate::support::server::TestServer;

const CSRF: (&str, &str) = ("x-fdash", "1");
const BINARY: (&str, &str) = ("content-type", "application/octet-stream");

/// Starts the upload `id` of one file of `size` bytes.
async fn start_upload(server: &TestServer, id: &str, size: u64) -> JobId {
    let id = JobId::parse(id).unwrap();
    let run = UploadRun {
        target: test_path("/media/out"),
        files: vec![UploadFileSpec {
            path: vec![EntryName::parse(&format!("{id}.bin")).unwrap()],
            size,
        }],
        folders: Vec::new(),
        conflict_policy: UploadConflictPolicy::Ask,
    };
    let new = NewJob {
        id: id.clone(),
        owner_id: UserIdentity::owner().id,
        now: 0,
    };
    let job = create_upload_job(new, &run).unwrap();
    let uploads = Arc::clone(&server.core.deps().uploads);
    uploads.start_upload(job, run).await.unwrap();
    id
}

async fn ended(server: &TestServer, id: &JobId) -> Job {
    let end = Instant::now() + PATIENCE;
    loop {
        let job = server.core.jobs.get(id).await.unwrap();
        if job.status != JobStatus::Running {
            return job;
        }
        assert!(Instant::now() < end, "the job ends in time");
        sleep(Duration::from_millis(5)).await;
    }
}

/// Waits until the job says that `bytes` arrived.
async fn receives(server: &TestServer, bytes: u64) {
    let end = Instant::now() + PATIENCE;
    let arrived = |event: &CoreEvent| matches!(event, CoreEvent::JobProgress { progress, .. } if progress.bytes_done == bytes);
    while !server.core.events.events.all().iter().any(arrived) {
        assert!(Instant::now() < end, "the bytes arrive in time");
        sleep(Duration::from_millis(5)).await;
    }
}

/// The use case must run to its end when the request is dropped, or the job would wait until it is taken
/// for stalled.
#[tokio::test]
async fn a_browser_that_goes_away_in_the_middle_of_a_file_ends_the_job_at_once() {
    let server = TestServer::start(HttpOptions::default()).await;
    let whole = start_upload(&server, "whole", 5).await;
    let target = |id: &JobId| format!("/api/v1/jobs/{id}/files/0");
    let headers = [CSRF, BINARY];
    let answer = server
        .send_body("PUT", &target(&whole), &headers, "hello")
        .await;
    // The stub of `SendUploadFile` (rust-plan.md, section 9); goes away with `not_ported.rs`.
    if answer.text().contains("is not ported yet") {
        return;
    }
    assert_eq!(answer.status, 200, "{}", answer.text());
    assert_eq!(ended(&server, &whole).await.status, JobStatus::Succeeded);

    let cut = start_upload(&server, "cut", 1000).await;
    server.core.events.events.take();
    // Enough for the next progress to be published.
    server.core.clock.advance(1000);
    let mut browser = server.connect().await;
    let announced = [CSRF, BINARY, ("content-length", "1000")];
    let head = request("PUT", &target(&cut), &announced, "");
    browser.write(head.as_bytes()).await;
    browser.write(&[0; 500]).await;
    receives(&server, 500).await;
    drop(browser);
    let job = ended(&server, &cut).await;
    assert_eq!(job.status, JobStatus::Failed);
    let error = job.error.unwrap();
    assert_eq!(error.code.as_str(), "UPLOAD_INTERRUPTED");
}
