//! Counterpart of the tests with very many items in `packages/domain/src/*.test.ts`, which are too large
//! for the vectors.

#![expect(clippy::expect_used, reason = "a test fails with a panic")]

use fdash_domain::{
    ClipboardMode, ConflictPolicy, DomainError, DownloadRun, EntryName, FormCheck, FormFieldKind,
    FormSchema, JobId, MAX_DOWNLOAD_ITEMS, MAX_DRAFT_SOURCES, MAX_TEMPLATE_OPERATIONS,
    MAX_UPLOAD_ITEMS, NewJob, PlanTemplateDraft, RootId, TemplateOperation, TextField,
    UploadConflictPolicy, UploadFileSpec, UploadRun, UserId, VfsPath, add_to_draft,
    create_download_job, create_draft_job, create_template_draft_job, create_upload_job,
};
use fdash_json::Json;

fn new_job() -> NewJob {
    NewJob {
        id: JobId::parse("job-1").expect("a valid id"),
        owner_id: UserId::owner(),
        now: 1_000,
    }
}

fn media() -> VfsPath {
    VfsPath::root(RootId::parse("media").expect("a valid id"))
}

fn names(count: usize) -> impl Iterator<Item = EntryName> {
    (0..count).map(|number| EntryName::parse(&format!("item {number}")).expect("a valid name"))
}

fn paths(count: usize) -> Vec<VfsPath> {
    names(count).map(|name| media().child(&name)).collect()
}

fn message<T>(result: Result<T, DomainError>) -> Option<String> {
    result.err().map(|error| error.message)
}

#[test]
fn a_clipboard_draft_has_a_limit_after_repeats_are_dropped() {
    let draft =
        |sources: &[VfsPath]| create_draft_job(new_job(), ClipboardMode::Copy, sources, |_| true);
    let most = paths(MAX_DRAFT_SOURCES);
    let full = draft(&[most.as_slice(), &most[..1]].concat()).expect("as many as allowed");
    let refused = Some("A clipboard draft holds at most 50000 items".to_owned());
    let more = paths(MAX_DRAFT_SOURCES + 1);
    assert_eq!(message(draft(&more)), refused);
    assert_eq!(
        message(add_to_draft(&full, &more[MAX_DRAFT_SOURCES..], |_| true)),
        refused
    );
    let details = draft(&more).err().and_then(|error| error.details);
    assert_eq!(
        details.map(|details| Json::Object(details).to_text()),
        Some(r#"{"limit":50000,"count":50001}"#.to_owned())
    );
}

#[test]
fn a_plan_template_has_a_limit() {
    let template = |count| {
        let operation = TemplateOperation {
            operation_id: "pack".to_owned(),
            input: Json::Null,
            inputs: Vec::new(),
            declared_outputs: Vec::new(),
        };
        let template = PlanTemplateDraft {
            title: "Pack".into(),
            plugin_id: "acme".to_owned(),
            plugin_version: "1.0.0".to_owned(),
            operations: vec![operation; count],
            conflict_policy: ConflictPolicy::Ask,
        };
        message(create_template_draft_job(new_job(), template, None))
    };
    assert_eq!(template(MAX_TEMPLATE_OPERATIONS), None);
    assert_eq!(
        template(MAX_TEMPLATE_OPERATIONS + 1),
        Some("A job waiting for Start holds at most 50000 operations".to_owned())
    );
}

#[test]
fn an_upload_has_a_limit_of_files_and_folders() {
    let upload = |folders| {
        let run = UploadRun {
            target: media(),
            files: names(MAX_UPLOAD_ITEMS - 1)
                .map(|name| UploadFileSpec {
                    path: vec![name],
                    size: 1,
                })
                .collect(),
            folders: vec![vec![EntryName::parse("folder").expect("a valid name")]; folders],
            conflict_policy: UploadConflictPolicy::Ask,
        };
        message(create_upload_job(new_job(), &run))
    };
    assert_eq!(upload(1), None);
    assert_eq!(
        upload(2),
        Some("An upload names at most 50000 files and folders".to_owned())
    );
}

#[test]
fn the_size_of_an_uploaded_file_is_a_number_javascript_holds() {
    let upload = |size| {
        let path = names(1).collect();
        let run = UploadRun {
            target: media(),
            files: vec![UploadFileSpec { path, size }],
            folders: Vec::new(),
            conflict_policy: UploadConflictPolicy::Ask,
        };
        message(create_upload_job(new_job(), &run))
    };
    assert_eq!(upload((1 << 53) - 1), None);
    for size in [1 << 53, u64::MAX] {
        assert_eq!(
            upload(size),
            Some("A file size must be a whole number of bytes".to_owned())
        );
    }
}

#[test]
fn a_download_has_a_limit() {
    let download = |count| {
        let run = DownloadRun {
            plugin_id: "acme".to_owned(),
            operation_id: "pack".to_owned(),
            sources: paths(count),
            file_name: EntryName::parse("media.zip").expect("a valid name"),
            mime: "application/zip".to_owned(),
        };
        message(create_download_job(new_job(), &run))
    };
    assert_eq!(download(MAX_DOWNLOAD_ITEMS), None);
    assert_eq!(
        download(MAX_DOWNLOAD_ITEMS + 1),
        Some("A download names at most 50000 items".to_owned())
    );
}

#[test]
fn a_form_value_has_a_limit_whatever_the_schema_allows() {
    let list = FormFieldKind::List {
        choices: None,
        default: None,
    };
    let schema = FormSchema {
        properties: [
            ("text", FormFieldKind::Text(TextField::default())),
            ("list", list),
        ]
        .map(|(key, kind)| (key, kind.into()))
        .into_iter()
        .collect(),
        ..FormSchema::default()
    };
    let accepts = |key: &str, value: Json| {
        let input = Json::Object([(key, value)].into_iter().collect());
        schema.check(&input, FormCheck::Complete).is_ok()
    };
    let text = |length| Json::from("x".repeat(length));
    let items = |count| Json::List(vec!["x".into(); count]);
    assert!(accepts("text", text(65_536)) && !accepts("text", text(65_537)));
    assert!(accepts("list", items(1_000)) && !accepts("list", items(1_001)));
}
