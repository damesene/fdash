//! Counterpart of `build` in `access.test.ts`: what the probes work on. Who adds a use case adds what
//! its probe needs.

use std::sync::Arc;

use fdash_application::plugins::{
    ColumnType, ManifestColumn, ManifestCommand, ManifestOperation, ManifestRendition,
    ManifestViewer, PluginAction, PluginCommandContext, PluginCommandPlacement, PluginDownloadRole,
    PluginFileAccess, PluginFormRequest, PluginManifestInfo, ReportTable,
};
use fdash_application::ports::{
    DownloadScheduler as _, GuestBytes, JobRepository as _, NewUserDataItem, PlanStore as _,
    PluginGuestAnswer, PluginGuestCall, PluginPackageManager as _, PluginPackageUpload,
    PluginRendition, UploadScheduler as _, UserDataStore as _, byte_source,
};
use fdash_application::testing::{
    FixedAccessPolicy, InMemoryPluginPackageManager, TestCore, discovered, test_manifest, test_path,
};
use fdash_application::use_cases::{FileHintRequest, PluginCommandOutcome, RenditionHint};
use fdash_domain::{
    ClipboardMode, ConflictPolicy, DomainError, DownloadRun, FormFieldKind, FormSchema, Job,
    JobStatus, NewJob, Operation, OutputKind, PixelSize, Plan, PlanId, PlanOrigin, PluginSource,
    RenditionFormat, TextField, UploadConflictPolicy, UploadFileSpec, UploadRun, UserIdentity,
    create_download_job, create_draft_job, create_plan_job, create_upload_job,
};

use super::plugin_core::{PluginCore, plugin_error};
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
pub(crate) const PAGE: &str = "ui/index.html";
/// The form the plugin opened.
pub(crate) const FORM: &str = "plan-000001";
/// The name of an uploaded package.
pub(crate) const NEW_PACKAGE: &str = "new.fdash-plugin";
/// The token of a package that waits for its confirmation.
pub(crate) const STAGED: &str = "staged-token-0001";

fn new_job(id: &str) -> NewJob {
    NewJob {
        id: job_id(id),
        owner_id: UserIdentity::owner().id,
        now: 0,
    }
}

/// A core under `policy` with everything the probes ask for.
pub(crate) fn seeded(policy: FixedAccessPolicy) -> PluginCore {
    let mut core = TestCore::new(policy);
    let mut packages = InMemoryPluginPackageManager::default();
    let new = test_manifest("newplug");
    packages.packages.insert(NEW_PACKAGE.to_owned(), new);
    let installed = packages.installed.get_mut().unwrap();
    installed.insert(PLUGIN.to_owned(), "1.0.0".to_owned());
    core.packages = Arc::new(packages);
    let plugin = discovered(manifest(), PluginSource::Installed);
    let test = PluginCore::with(core, [plugin], |_| {});
    test.run(seed_jobs(&test.core)).unwrap();
    test.run(seed_plugin(&test.core)).unwrap();
    test.answer_with(|call, _| answer(call));
    let context = PluginCommandContext {
        selection: vec![test_path(FILE)],
        layout: "dual".to_owned(),
        pointer: "fine".to_owned(),
        ..PluginCommandContext::default()
    };
    // The plugin answers the command with a form, for the probe that answers it. Under a policy that
    // refuses there is none.
    let invoke = &test.use_cases.invoke_plugin_command;
    let opened = test.run(invoke.execute(&test.owner, PLUGIN, COMMAND, context));
    if let Ok(PluginCommandOutcome::Form(form)) = opened {
        assert_eq!(form.id, FORM);
    }
    test.core.access.checks.take();
    test
}

fn manifest() -> PluginManifestInfo {
    let mut manifest = test_manifest(PLUGIN);
    manifest.permissions.fs = PluginFileAccess::Read;
    let uses = ["operation.download", "renditions"];
    manifest.capabilities.uses = uses.map(str::to_owned).into();
    let contributes = &mut manifest.contributes;
    contributes.commands = vec![ManifestCommand {
        id: COMMAND.to_owned(),
        title: "SHA-256".into(),
        placements: vec![PluginCommandPlacement::ContextMenu],
        when: None,
        keys: Vec::new(),
        icon: None,
        variants: Vec::new(),
        category: None,
    }];
    contributes.operations = vec![ManifestOperation {
        id: PACK.to_owned(),
        title: "Pack".into(),
        output: OutputKind::File,
        form: None,
        download: Some(PluginDownloadRole {
            label: "Zip archive".into(),
            extension: ".zip".to_owned(),
            mime: "application/zip".to_owned(),
        }),
    }];
    let greeting = FormFieldKind::Text(TextField::default());
    contributes.settings = Some(FormSchema {
        properties: [("greeting", greeting.into())].into_iter().collect(),
        ..FormSchema::default()
    });
    contributes.columns = vec![ManifestColumn {
        id: COLUMN.to_owned(),
        title: "Size".into(),
        column_type: ColumnType::Number,
    }];
    contributes.renditions = vec![ManifestRendition {
        id: "text".to_owned(),
        file_types: Vec::new(),
        extensions: vec![".txt".to_owned()],
    }];
    contributes.viewers = vec![ManifestViewer {
        id: format!("{PLUGIN}.view"),
        title: "View".into(),
        page: PAGE.to_owned(),
        file_types: Vec::new(),
        extensions: vec![".txt".to_owned()],
        mime_types: Vec::new(),
        mobile: true,
    }];
    manifest
}

/// What the plugin answers: its command opens a form, and the answer to the form does nothing.
fn answer(call: &PluginGuestCall) -> Result<PluginGuestAnswer, DomainError> {
    Ok(match call {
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
        PluginGuestCall::ComputeColumn(_) => PluginGuestAnswer::ComputeColumn(vec![1.into()]),
        PluginGuestCall::Render(_) => PluginGuestAnswer::Render(PluginRendition {
            format: RenditionFormat::Webp,
            size: PixelSize {
                width: 1,
                height: 1,
            },
            source_size: None,
            placeholder: None,
            bytes: GuestBytes(byte_source(vec![1])),
        }),
        other => return Err(plugin_error(other.method())),
    })
}

async fn seed_plugin(core: &TestCore) -> Result<(), DomainError> {
    let kept = NewUserDataItem {
        id: "kept".to_owned(),
        updated_at: 0,
        value: 1.into(),
    };
    let owner = UserIdentity::owner().id;
    core.user_data.save_item(&owner, "sets", kept, None).await?;
    core.plugin_assets
        .seed(&format!("/plugins/{PLUGIN}"), PAGE, "<p>");
    let report = ReportTable {
        title: None,
        columns: Vec::new(),
        rows: Vec::new(),
    };
    core.jobs.save_report(&job_id(FINISHED), &report).await?;
    // A package staged for confirmation and a removal to cancel.
    let upload = PluginPackageUpload {
        file_name: NEW_PACKAGE.to_owned(),
        size_bytes: None,
        data: bytes(&["p"]),
    };
    let staged = core.packages.stage_install(upload).await?;
    assert_eq!(staged.token, STAGED);
    core.packages.stage_remove(PLUGIN, false).await?;
    Ok(())
}

/// A token for the content of [`FILE`], from a core that allows everything: `ReadContentByCapability`
/// itself has to ask the policy.
pub(crate) fn file_token() -> String {
    let test = seeded(FixedAccessPolicy::allow());
    let create = &test.use_cases.create_file_url;
    let grant = test.run(create.execute(&test.owner, PLUGIN, &test_path(FILE)));
    grant.unwrap().token
}

/// A token for a rendition of [`FILE`], made likewise.
pub(crate) fn rendition_token() -> String {
    let test = seeded(FixedAccessPolicy::allow());
    let item = FileHintRequest {
        path: test_path(FILE),
        probe: false,
        any_type: false,
        rendition: true,
        facts: false,
    };
    let hints = &test.use_cases.get_file_hints;
    let hints = test.run(hints.execute(&test.owner, &[item], 128.0));
    match hints.unwrap().pop().unwrap().rendition {
        Some(RenditionHint::Available(link)) => link.token,
        other => panic!("no rendition: {other:?}"),
    }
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
