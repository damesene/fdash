//! Counterpart of `download-jobs.test.ts`.

use std::sync::Arc;

use fdash_application::plugins::{PluginDownloadRole, PluginOperationDeclaration};
use fdash_application::testing::test_path;
use fdash_application::use_cases::DownloadRequest;
use fdash_domain::{DomainError, DomainErrorCode, Job, JobKind, JobLabel, JobStatus, OutputKind};
use fdash_json::Json;

use super::support::{Setup, code, guest, job_id, name, root};

pub(crate) fn operation(id: &str, download: bool) -> PluginOperationDeclaration {
    let role = || PluginDownloadRole {
        label: "Zip archive".into(),
        extension: ".zip".to_owned(),
        mime: "application/zip".to_owned(),
    };
    PluginOperationDeclaration {
        plugin_id: "archive-zip".to_owned(),
        operation_id: id.to_owned(),
        title: id.into(),
        output: if download {
            OutputKind::File
        } else {
            OutputKind::Directory
        },
        input_schema: Json::Null,
        download: download.then(role),
    }
}

fn setup() -> Setup {
    let test = Setup::new(|core| {
        let media = root(core, "/media");
        media
            .seed_file("/photos/a.jpg", "a")
            .seed_file("/photos/b.jpg", "b")
            .seed_dir("/photos/trip");
        vec![Arc::new(media)]
    });
    let operations = [operation("pack", true), operation("unpack", false)];
    test.core
        .plugins
        .operations
        .lock()
        .unwrap()
        .extend(operations);
    test
}

fn create(test: &Setup, sources: &[&str], operation_id: &str) -> Result<Job, DomainError> {
    let request = DownloadRequest {
        sources: sources.iter().map(|path| test_path(path)).collect(),
        plugin_id: "archive-zip".to_owned(),
        operation_id: operation_id.to_owned(),
    };
    let created = test
        .use_cases
        .create_download_job
        .execute(&test.owner, request);
    test.run(created)
}

#[test]
fn labels_a_queued_job_with_its_items_and_a_file_named_after_the_folder() {
    let test = setup();
    let sources = ["/media/photos/a.jpg", "/media/photos/trip"];
    let job = create(&test, &sources, "pack").unwrap();
    assert_eq!(
        (job.kind, job.status),
        (JobKind::Download, JobStatus::Queued)
    );
    let JobLabel::Download { items, file_name } = job.label else {
        panic!("{:?}", job.label);
    };
    assert_eq!(
        (items.names, items.count),
        (vec![name("a.jpg"), name("trip")], 2)
    );
    assert_eq!(file_name, name("photos.zip"));
}

#[test]
fn refuses_a_missing_item_an_operation_without_the_role_and_a_disabled_plugin() {
    let test = setup();
    let refused = |source, operation| code(create(&test, &[source], operation));
    assert_eq!(
        refused("/media/photos/missing", "pack"),
        DomainErrorCode::NotFound
    );
    assert_eq!(
        refused("/media/photos", "unpack"),
        DomainErrorCode::NotFound
    );
    assert_eq!(refused("/media", "pack"), DomainErrorCode::ValidationError);
    let several = create(
        &test,
        &["/media/photos/a.jpg", "/media/photos/trip"],
        "pack",
    );
    assert!(several.is_ok());
    // The registry lists the operations of enabled plugins only.
    test.core.plugins.operations.lock().unwrap().clear();
    assert_eq!(refused("/media/photos", "pack"), DomainErrorCode::NotFound);
}

#[test]
fn is_opened_only_by_its_owner_once() {
    let test = setup();
    let job = create(&test, &["/media/photos"], "pack").unwrap();
    let stranger = guest();
    let open = |who, id| test.run(test.use_cases.open_download.execute(who, id));
    assert_eq!(code(open(&stranger, &job.id)), DomainErrorCode::NotFound);
    let opened = open(&test.owner, &job.id).unwrap();
    assert_eq!(
        (opened.file_name, opened.mime.as_str()),
        (name("photos.zip"), "application/zip")
    );
    let again = open(&test.owner, &job.id);
    assert_eq!(code(again), DomainErrorCode::InvalidTransition);
    let unknown = job_id("nope");
    let unknown = open(&test.owner, &unknown);
    assert_eq!(code(unknown), DomainErrorCode::NotFound);
}
