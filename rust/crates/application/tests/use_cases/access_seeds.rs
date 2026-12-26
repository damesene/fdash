//! What the probes of `access.rs` work on.

use std::sync::{Arc, Mutex};

use fdash_application::plugins::{
    ColumnType, ManifestColumn, ManifestCommand, ManifestOperation, ManifestRendition,
    ManifestScreen, ManifestViewer, PluginAction, PluginCommandContext, PluginCommandPlacement,
    PluginContributions, PluginDownloadRole, PluginFileAccess, PluginFormRequest,
    PluginManifestInfo, ReportCell, ReportColumn, ReportTable,
};
use fdash_application::ports::{
    DownloadScheduler as _, GuestBytes, JobRepository as _, NewUserDataItem, PlanStore as _,
    PluginGuestAnswer, PluginGuestCall, PluginPackageManager as _, PluginPackageUpload,
    PluginRendition, UploadScheduler as _, UserDataStore as _, byte_source,
};
use fdash_application::screens::NewScreen;
use fdash_application::testing::{
    FixedAccessPolicy, InMemoryPluginPackageManager, TestCore, indexed_plugin, offered_version,
    plugin_index, test_manifest, test_path,
};
use fdash_application::use_cases::PluginCommandOutcome;
use fdash_domain::{
    ClipboardMode, ConflictPolicy, DomainError, DownloadRun, FormFieldKind, FormSchema, Job,
    JobStatus, NewJob, Operation, OutputKind, PixelSize, Plan, PlanId, PlanOrigin, RenditionFormat,
    TextField, UploadConflictPolicy, UploadFileSpec, UploadRun, UserIdentity, create_download_job,
    create_draft_job, create_plan_job, create_upload_job,
};

use fdash_json::Json;

use super::plugin_core::{PluginCore, builtin};
use super::support::{bytes, job_id, name};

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
pub(crate) const COMMAND: &str = "checksum.sha256";
pub(crate) const COLUMN: &str = "checksum.size";
pub(crate) const RENDITION: &str = "text";
pub(crate) const FORM: &str = "plan-000001";
pub(crate) const NEW_PACKAGE: &str = "new.fdplug";
pub(crate) const SCREEN: &str = "checksum.screen";
pub(crate) const OPEN_SCREEN: &str = "session-open";
pub(crate) const STAGED_TOKEN: &str = "staged-token-0001";

fn new_job(id: &str) -> NewJob {
    NewJob {
        id: job_id(id),
        owner_id: UserIdentity::owner().id,
        now: 0,
    }
}

/// A core with one of everything the probes name.
pub(crate) fn seeded(access: FixedAccessPolicy) -> PluginCore {
    let mut core = TestCore::new(access);
    let mut packages = InMemoryPluginPackageManager::default();
    packages.packages = [
        (NEW_PACKAGE.to_owned(), test_manifest("newplug")),
        ("tidy-1.0.0.fdplug".to_owned(), test_manifest("tidy")),
    ]
    .into();
    core.index_store.seed(plugin_index(vec![indexed_plugin(
        "tidy",
        vec![offered_version("1.0.0", "^0.6.0")],
    )]));
    packages.installed = Mutex::new([(PLUGIN.to_owned(), "1.0.0".to_owned())].into());
    core.packages = Arc::new(packages);
    let location = format!("/plugins/{PLUGIN}");
    core.plugin_assets.seed(&location, "ui/index.html", "<p>");
    core.run(seed_jobs(&core)).unwrap();
    core.run(seed_storage(&core)).unwrap();
    let test = PluginCore::with(core, [builtin(plugin())], |_| {});
    test.answer_with(|call, _| Ok(answer(call)));
    test.run(seed_waiting(&test)).unwrap();
    test.core.access.checks.take();
    test
}

/// The plugin of the probes, with one of each contribution they ask for.
fn plugin() -> PluginManifestInfo {
    let mut manifest = test_manifest(PLUGIN);
    manifest.permissions.fs = PluginFileAccess::Read;
    manifest.capabilities.uses = [
        "operation.download",
        "renditions",
        "frame.tasks",
        "frame.kv",
        "screens",
    ]
    .map(str::to_owned)
    .into();
    let greeting = FormFieldKind::Text(TextField::default());
    manifest.contributes = PluginContributions {
        commands: vec![ManifestCommand {
            id: COMMAND.to_owned(),
            title: "SHA-256".into(),
            placements: vec![PluginCommandPlacement::ContextMenu],
            when: None,
            keys: Vec::new(),
            icon: None,
            variants: Vec::new(),
            category: None,
            page: None,
        }],
        operations: vec![ManifestOperation {
            id: PACK.to_owned(),
            title: "Pack".into(),
            output: OutputKind::File,
            form: None,
            download: Some(PluginDownloadRole {
                label: "Zip archive".into(),
                extension: ".zip".to_owned(),
                mime: "application/zip".to_owned(),
            }),
        }],
        settings: Some(FormSchema {
            properties: [("greeting", greeting.into())].into_iter().collect(),
            ..FormSchema::default()
        }),
        columns: vec![ManifestColumn {
            id: COLUMN.to_owned(),
            title: "Size".into(),
            column_type: ColumnType::Number,
        }],
        renditions: vec![ManifestRendition {
            id: RENDITION.to_owned(),
            file_types: Vec::new(),
            extensions: vec![".txt".to_owned()],
        }],
        viewers: vec![ManifestViewer {
            id: format!("{PLUGIN}.view"),
            title: "View".into(),
            page: "ui/index.html".to_owned(),
            file_types: Vec::new(),
            extensions: vec![".txt".to_owned()],
            mime_types: Vec::new(),
            mobile: true,
        }],
        screens: vec![ManifestScreen {
            id: SCREEN.to_owned(),
            title: "Screen".into(),
        }],
        ..PluginContributions::default()
    };
    manifest
}

/// A command opens a form; its answer runs the command again, which then does nothing.
fn answer(call: &PluginGuestCall) -> PluginGuestAnswer {
    let size = PixelSize {
        width: 1,
        height: 1,
    };
    match call {
        PluginGuestCall::InvokeCommand(call) if call.context.form_values.is_none() => {
            PluginGuestAnswer::InvokeCommand(PluginAction::OpenForm(PluginFormRequest {
                title: "Ask".into(),
                schema: FormSchema::default(),
                initial_values: None,
                submit_command: COMMAND.to_owned(),
                context: None,
            }))
        }
        PluginGuestCall::InvokeCommand(_) => PluginGuestAnswer::InvokeCommand(PluginAction::None),
        PluginGuestCall::ComputeColumn(call) => {
            let cells = call.entries.iter().map(|_| 1.into());
            PluginGuestAnswer::ComputeColumn(cells.collect())
        }
        PluginGuestCall::Render(_) => PluginGuestAnswer::Render(PluginRendition {
            format: RenditionFormat::Webp,
            size,
            source_size: None,
            placeholder: None,
            bytes: GuestBytes(byte_source(vec![1])),
        }),
        PluginGuestCall::RunScreen(_) => PluginGuestAnswer::RunScreen(()),
        other => panic!("no probe leads to {other:?}"),
    }
}

/// What a command of a probe is asked for.
pub(crate) fn command_context() -> PluginCommandContext {
    PluginCommandContext {
        selection: vec![test_path(FILE)],
        layout: "dual".to_owned(),
        pointer: "fine".to_owned(),
        ..PluginCommandContext::default()
    }
}

/// What waits for an answer: a staged package, a removal and a form. The plugins are loaded already,
/// which would carry the changes out.
async fn seed_waiting(test: &PluginCore) -> Result<(), DomainError> {
    let packages = &test.core.packages;
    let upload = PluginPackageUpload {
        file_name: NEW_PACKAGE.to_owned(),
        size_bytes: None,
        data: bytes(&["p"]),
        origin: None,
    };
    assert_eq!(packages.stage_install(upload).await?.token, STAGED_TOKEN);
    packages.stage_remove(PLUGIN, false).await?;
    let invoke = &test.use_cases.invoke_plugin_command;
    let caller = (&test.owner).into();
    let opened = invoke.execute(&caller, PLUGIN, COMMAND, command_context());
    // Under the policy that refuses everything there is no form.
    if let Ok(PluginCommandOutcome::Form(form)) = opened.await {
        assert_eq!(form.id, FORM);
    }
    let screen = NewScreen {
        session: OPEN_SCREEN.to_owned(),
        plugin_id: PLUGIN.to_owned(),
        screen_id: SCREEN.to_owned(),
        opening: Json::Null,
    };
    test.core.screens.open(&(&test.owner).into(), screen)?;
    Ok(())
}

async fn seed_storage(core: &TestCore) -> Result<(), DomainError> {
    let item = NewUserDataItem {
        id: "kept".to_owned(),
        value: 1.into(),
        updated_at: 0,
    };
    let owner = UserIdentity::owner().id;
    core.user_data.save_item(&owner, "sets", item, None).await?;
    let report = ReportTable {
        title: None,
        columns: vec![ReportColumn {
            id: "name".into(),
            title: "Name".into(),
            kind: ColumnType::Text,
        }],
        rows: vec![
            [("name", ReportCell::Text("a.txt".into()))]
                .into_iter()
                .collect(),
        ],
    };
    core.jobs.save_report(&job_id(FINISHED), &report).await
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
