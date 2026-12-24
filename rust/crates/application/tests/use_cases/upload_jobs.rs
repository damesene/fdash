//! Counterpart of `upload-jobs.test.ts`; how uploads stop is in `upload_stops.rs`.

use std::sync::Arc;

use fdash_application::CoreEvent;
use fdash_application::jobs::UPLOAD_PROGRESS_INTERVAL_MS;
use fdash_application::ports::UploadScheduler as _;
use fdash_application::ports::{ByteSource, CancelSource, Clock as _, JobScheduler as _};
use fdash_application::testing::{InMemoryVfs, test_path};
use fdash_application::use_cases::CreateUploadOutcome;
use fdash_domain::{
    DomainError, DomainErrorCode, EntryName, Job, JobId, JobKind, JobLabel, JobStatus, NameRules,
    NewJob, UploadConflictPolicy, UploadFileSpec, UploadRun, create_upload_job,
};

use super::support::{Setup, bytes, code, detail, guest, job_id, name, root};
use super::upload_file::WINDOWS_NAMES;

pub(crate) struct Uploads {
    pub(crate) test: Setup,
    pub(crate) media: Arc<InMemoryVfs>,
}

pub(crate) fn setup(names: Option<NameRules>) -> Uploads {
    let mut media = None;
    let test = Setup::with(
        |core| {
            let made = root(core, "/media").with_capabilities(|can| can.name_rules = names);
            made.seed_file("/up/a.txt", "old").seed_dir("/up/photos");
            vec![Arc::clone(media.insert(Arc::new(made)))]
        },
        |_, deps| deps.limits.max_upload_bytes = 100,
    );
    let media = media.unwrap();
    Uploads { test, media }
}

fn names(path: &str) -> Vec<EntryName> {
    path.split('/').map(name).collect()
}

/// An upload of files with these sizes and of folders.
pub(crate) fn upload(files: &[(&str, u64)], folders: &[&str]) -> UploadRun {
    let file = |(path, size): &(&str, u64)| UploadFileSpec {
        path: names(path),
        size: *size,
    };
    UploadRun {
        target: test_path("/media/up"),
        files: files.iter().map(file).collect(),
        folders: folders.iter().map(|path| names(path)).collect(),
        conflict_policy: UploadConflictPolicy::Ask,
    }
}

impl Uploads {
    fn create(&self, run: UploadRun) -> Result<CreateUploadOutcome, DomainError> {
        let create = &self.test.use_cases.create_upload_job;
        self.test.run(create.execute(&self.test.owner, run))
    }

    pub(crate) fn start(&self, run: UploadRun) -> Job {
        let started = match self.create(run).unwrap() {
            CreateUploadOutcome::Started(job) => Some(*job),
            CreateUploadOutcome::Exists(_) => None,
        };
        started.unwrap()
    }

    /// Sends file `index` of a job; `request` is the signal of the HTTP request.
    pub(crate) async fn send(
        &self,
        id: &JobId,
        index: usize,
        data: ByteSource,
        request: &CancelSource,
    ) -> Result<Job, DomainError> {
        let (send, owner) = (&self.test.use_cases.send_upload_file, &self.test.owner);
        send.execute(owner, id, index, data, request.signal(), None)
            .await
    }

    pub(crate) fn send_now(
        &self,
        id: &JobId,
        index: usize,
        content: &'static str,
    ) -> Result<Job, DomainError> {
        let request = CancelSource::new();
        self.test
            .run(self.send(id, index, bytes(&[content]), &request))
    }

    pub(crate) fn names(&self, folder: &str) -> Vec<String> {
        self.test.names(&self.media, folder)
    }

    fn text(&self, path: &str) -> String {
        self.media.read_text(path).unwrap()
    }
}

#[test]
fn receives_its_files_in_order_as_one_job_with_progress() {
    let uploads = setup(None);
    let (test, start) = (&uploads.test, uploads.test.core.clock.now());
    let job = uploads.start(upload(&[("b.txt", 4), ("c.txt", 2)], &[]));
    assert_eq!(
        (job.kind, job.status),
        (JobKind::Upload, JobStatus::Running)
    );
    assert_eq!(job.started_at, Some(start));
    let JobLabel::Upload { items, target } = &job.label else {
        panic!("{:?}", job.label);
    };
    assert_eq!(items.names, [name("b.txt"), name("c.txt")]);
    assert_eq!((items.count, target), (2, &test_path("/media/up")));
    assert_eq!(test.status(&job.id), JobStatus::Running);
    test.core.clock.advance(UPLOAD_PROGRESS_INTERVAL_MS);
    let request = CancelSource::new();
    let first = uploads.send(&job.id, 0, bytes(&["BB", "BB"]), &request);
    let first = test.run(first).unwrap().progress;
    assert_eq!((first.bytes_done, first.bytes_total), (4, Some(6)));
    assert_eq!((first.items_done, first.items_total), (1, Some(2)));
    let live = test.core.coordinator.live(&job.id).unwrap().job;
    assert_eq!(live.progress.items_done, 1);
    let events = test.core.events.events.all();
    let is_progress = |event: &CoreEvent| matches!(event, CoreEvent::JobProgress { .. });
    assert!(events.iter().any(is_progress));
    let last = uploads.send_now(&job.id, 1, "CC").unwrap();
    assert_eq!(last.status, JobStatus::Succeeded);
    let stored = test.stored(&job.id).unwrap();
    assert_eq!(stored.status, JobStatus::Succeeded);
    assert_eq!(
        (stored.progress.bytes_done, stored.progress.items_done),
        (6, 2)
    );
    assert_eq!(
        stored.finished_at,
        Some(start + UPLOAD_PROGRESS_INTERVAL_MS)
    );
    assert_eq!(uploads.text("/up/b.txt"), "BBBB");
    assert_eq!(uploads.text("/up/c.txt"), "CC");
    let updated: Vec<_> = test.updated().iter().map(|job| job.status).collect();
    assert_eq!(updated, [JobStatus::Running, JobStatus::Succeeded]);
}

#[test]
fn asks_about_existing_names_before_anything_is_created_then_starts_as_chosen() {
    let uploads = setup(None);
    let files = [("new.txt", 1), ("a.txt", 3)];
    let asked = uploads.create(upload(&files, &["made"])).unwrap();
    assert_eq!(asked, CreateUploadOutcome::Exists(vec![1]));
    // Nothing was created: no job, no folder.
    assert_eq!(uploads.names("/media/up"), ["a.txt", "photos"]);
    assert_eq!(uploads.test.stored_ids().len(), 0);
    let renamed = uploads.start(UploadRun {
        conflict_policy: UploadConflictPolicy::Rename,
        ..upload(&files, &[])
    });
    uploads.send_now(&renamed.id, 0, "N").unwrap();
    uploads.send_now(&renamed.id, 1, "NEW").unwrap();
    assert_eq!(uploads.text("/up/a.txt"), "old");
    assert_eq!(uploads.text("/up/a (2).txt"), "NEW");
}

#[test]
fn creates_a_dropped_folder_tree_empty_folders_too_as_part_of_one_job() {
    let uploads = setup(None);
    let files = [("trip/day1/a.jpg", 1), ("photos/b.jpg", 1)];
    let job = uploads.start(upload(&files, &["trip/empty"]));
    let JobLabel::Upload { items, .. } = &job.label else {
        panic!("{:?}", job.label);
    };
    assert_eq!(items.names, [name("trip"), name("photos")]);
    assert_eq!(items.count, 2);
    assert_eq!(uploads.names("/media/up/trip"), ["day1", "empty"]);
    uploads.send_now(&job.id, 0, "A").unwrap();
    uploads.send_now(&job.id, 1, "B").unwrap();
    assert_eq!(uploads.names("/media/up/trip/day1"), ["a.jpg"]);
    assert_eq!(uploads.names("/media/up/photos"), ["b.jpg"]);
    assert_eq!(uploads.test.status(&job.id), JobStatus::Succeeded);
}

#[test]
fn is_done_at_once_when_it_only_creates_folders() {
    let uploads = setup(None);
    let job = uploads.start(upload(&[], &["only"]));
    assert_eq!(job.status, JobStatus::Succeeded);
    assert_eq!(uploads.names("/media/up"), ["a.txt", "only", "photos"]);
}

#[test]
fn refuses_a_file_too_large_and_a_file_where_a_folder_goes_before_any_job() {
    let uploads = setup(None);
    let large = uploads.create(upload(&[("x", 101)], &[])).unwrap_err();
    assert_eq!(large.code, DomainErrorCode::ValidationError);
    assert_eq!(detail(&large, "reason"), r#""tooLarge""#);
    let clash = uploads.create(upload(&[("a.txt/inside.txt", 1)], &[]));
    assert_eq!(code(clash), DomainErrorCode::AlreadyExists);
    assert_eq!(uploads.test.stored_ids().len(), 0);
}

#[test]
fn refuses_a_name_the_target_root_cannot_store_before_creating_anything() {
    let uploads = setup(Some(WINDOWS_NAMES));
    let refused = uploads.create(upload(&[("new/what?.txt", 1)], &["new"]));
    let refused = refused.unwrap_err();
    assert_eq!(refused.code, DomainErrorCode::InvalidName);
    assert_eq!(detail(&refused, "path"), r#""/media/up/new/what?.txt""#);
    assert_eq!(detail(&refused, "problem"), r#""reservedCharacter""#);
    assert_eq!(detail(&refused, "suggestedName"), r#""what_.txt""#);
    assert!(!uploads.media.exists("/up/new"));
    assert_eq!(uploads.test.stored_ids().len(), 0);
}

#[test]
fn answers_a_repeated_start_and_a_repeated_file_without_acting_twice() {
    let uploads = setup(None);
    let test = &uploads.test;
    let run = upload(&[("once.txt", 1), ("twice.txt", 1)], &[]);
    let new = NewJob {
        id: job_id("u1"),
        owner_id: test.owner.id.clone(),
        now: test.core.clock.now(),
    };
    let job = create_upload_job(new, &run).unwrap();
    let start = || {
        let coordinator = &test.core.coordinator;
        test.run(coordinator.start_upload(job.clone(), run.clone()))
    };
    assert_eq!(start().unwrap(), start().unwrap());
    // Files go in order.
    let early = uploads.send_now(&job.id, 1, "2");
    assert_eq!(code(early), DomainErrorCode::ValidationError);
    uploads.send_now(&job.id, 0, "1").unwrap();
    uploads.send_now(&job.id, 0, "other").unwrap();
    assert_eq!(uploads.text("/up/once.txt"), "1");
}

#[test]
fn looks_missing_to_another_user() {
    let uploads = setup(None);
    let job = uploads.start(upload(&[("mine", 1)], &[]));
    let (send, request) = (
        &uploads.test.use_cases.send_upload_file,
        CancelSource::new(),
    );
    let guest = guest();
    let foreign = send.execute(&guest, &job.id, 0, bytes(&["x"]), request.signal(), None);
    assert_eq!(code(uploads.test.run(foreign)), DomainErrorCode::NotFound);
}
