//! Counterpart of `build` in `access.test.ts`: what the probes work on. Who ports a use case adds what
//! its probe needs.

use std::sync::Arc;

use fdash_application::plugins::{PluginDownloadRole, PluginOperationDeclaration};
use fdash_application::ports::{
    DownloadScheduler as _, JobRepository as _, PlanStore as _, UploadScheduler as _,
};
use fdash_application::testing::{TestCore, test_path};
use fdash_domain::{
    ClipboardMode, ConflictPolicy, DomainError, DownloadRun, Job, JobStatus, NewJob, Operation,
    OutputKind, Plan, PlanId, PlanOrigin, UploadConflictPolicy, UploadFileSpec, UploadRun,
    UserIdentity, create_download_job, create_draft_job, create_plan_job, create_upload_job,
};
use fdash_json::Json;

use super::support::{job_id, name};

pub(crate) const FILE: &str = "/media/docs/a.txt";
pub(crate) const OUT: &str = "/media/out";
pub(crate) const PLAN: &str = "plan-seeded";
pub(crate) const RUNNING: &str = "job-running";
pub(crate) const INTERRUPTED: &str = "job-interrupted";
pub(crate) const FINISHED: &str = "job-finished";
pub(crate) const FAILED: &str = "job-failed";
pub(crate) const DRAFT: &str = "job-draft";
pub(crate) const UPLOAD: &str = "job-upload";
pub(crate) const DOWNLOAD: &str = "job-download";
pub(crate) const PLUGIN: &str = "checksum";
pub(crate) const PACK: &str = "pack";

fn new_job(id: &str) -> NewJob {
    NewJob {
        id: job_id(id),
        owner_id: UserIdentity::owner().id,
        now: 0,
    }
}

pub(crate) fn seed(core: &TestCore) {
    core.run(seed_jobs(core)).unwrap();
    let role = PluginDownloadRole {
        label: "Zip archive".into(),
        extension: ".zip".to_owned(),
        mime: "application/zip".to_owned(),
    };
    let pack = PluginOperationDeclaration {
        plugin_id: PLUGIN.to_owned(),
        operation_id: PACK.to_owned(),
        title: "Pack".into(),
        output: OutputKind::File,
        input_schema: Json::Null,
        download: Some(role),
    };
    core.plugins.operations.lock().unwrap().push(pack);
}

async fn seed_jobs(core: &TestCore) -> Result<(), DomainError> {
    let plan = Arc::new(Plan {
        id: PlanId::parse(PLAN)?,
        title: "Delete".into(),
        origin: PlanOrigin::Core,
        operations: vec![Operation::Delete {
            path: test_path(FILE),
        }],
        conflict_policy: ConflictPolicy::Skip,
    });
    let owner = UserIdentity::owner().id;
    core.plans.put(Arc::clone(&plan), &owner).await;
    for (id, status) in [
        (RUNNING, JobStatus::Running),
        (INTERRUPTED, JobStatus::Interrupted),
        (FINISHED, JobStatus::Succeeded),
        (FAILED, JobStatus::Failed),
    ] {
        let job = create_plan_job(new_job(id), Arc::clone(&plan), None);
        core.jobs.save(&Job { status, ..job }).await?;
    }
    let sources = [test_path(FILE)];
    let draft = create_draft_job(new_job(DRAFT), ClipboardMode::Copy, &sources, |_| true)?;
    core.jobs.save(&draft).await?;
    let upload = UploadRun {
        target: test_path(OUT),
        files: vec![UploadFileSpec {
            path: vec![name("sent.txt")],
            size: 1,
        }],
        folders: Vec::new(),
        conflict_policy: UploadConflictPolicy::Ask,
    };
    let job = create_upload_job(new_job(UPLOAD), &upload)?;
    core.coordinator.start_upload(job, upload).await?;
    let download = DownloadRun {
        plugin_id: PLUGIN.to_owned(),
        operation_id: PACK.to_owned(),
        sources: sources.into(),
        file_name: name("a.txt.zip"),
        mime: "application/zip".to_owned(),
    };
    let job = create_download_job(new_job(DOWNLOAD), &download)?;
    core.coordinator.create_download(job, download).await?;
    Ok(())
}
