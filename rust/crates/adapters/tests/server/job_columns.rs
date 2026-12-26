//! The versioned formats of the columns of a job.

use fdash_application::ports::JobRepository;
use fdash_domain::{
    ClipboardMode, ConflictPolicy, DownloadRun, EditChange, EditPiece, ExpectedFile, FileContent,
    FileEdit, FilePart, Job, JobDraft, JobLabel, JobStatus, Operation, Plan, PlanTemplateDraft,
    TemplateOperation, TransferDraft, UploadConflictPolicy, UploadFileSpec, UploadRun,
    create_download_job, create_upload_job,
};

use crate::folder::json;
use crate::job_database::{
    JobDatabase, byte_name, id, items, labelled, name, new_job, path, plan_job,
};
use crate::run;

fn interrupted(id: &str) -> Job {
    Job {
        status: JobStatus::Interrupted,
        ..plan_job(id)
    }
}

fn draft(id: &str, draft: JobDraft) -> Job {
    Job {
        status: JobStatus::Draft,
        plan: None,
        draft: Some(draft.into()),
        ..plan_job(id)
    }
}

#[test]
fn a_job_with_an_unreadable_plan_or_steps_of_another_format_is_not_resumable() {
    run(async {
        let db = JobDatabase::new();
        for name in ["corrupt", "newer", "steps"] {
            db.jobs.save(&interrupted(name)).await.unwrap();
        }
        db.execute("UPDATE jobs SET plan_json = '{ broken' WHERE id = 'corrupt'");
        db.execute(r#"UPDATE jobs SET plan_json = '{"schemaVersion": 9}' WHERE id = 'newer'"#);
        db.execute("UPDATE jobs SET step_ref_format = 0 WHERE id = 'steps'");
        for (name, part, has_plan) in [
            ("corrupt", "job-plan", false),
            ("newer", "newer", false),
            ("steps", "format 0", true),
        ] {
            let job = db.jobs.get(&id(name)).await.unwrap();
            let reason = job.not_resumable.unwrap();
            assert!(reason.contains(part), "{reason}");
            assert_eq!(job.plan.is_some(), has_plan);
        }
    });
}

/// What the user agreed to in the preview is what runs after a restart, with every number of it.
#[test]
fn an_edit_of_a_file_is_stored_whole() {
    let part = FilePart {
        offset: 1,
        length: 9,
        sha256: [0xc3; 32],
    };
    let old = EditPiece::Old {
        offset: 10,
        length: 1 << 40,
    };
    let picture = EditPiece::File {
        path: path("/media").child(&byte_name()),
        part,
    };
    let new = |length| EditPiece::New { length };
    let zeros = EditPiece::Zeros { length: 5 };
    let expected = ExpectedFile {
        size: (1 << 40) + 10,
        mtime_ms: -3,
        parts: vec![part],
    };
    let change = |before: Option<&str>, after: Option<&str>| EditChange {
        label: "Title".to_owned(),
        before: before.map(Into::into),
        after: after.map(Into::into),
    };
    let mut edit = FileEdit::new(
        path("/media").child(&byte_name()),
        expected,
        vec![new(2), zeros, picture, old, new(1)],
        FileContent::new(vec![0, 255, 7]),
        vec![change(None, Some("a")), change(Some("b"), None)],
        true,
    );
    edit.links = Some(3);
    edit.may_separate_links = true;
    let mut plain = edit.clone();
    (plain.links, plain.may_separate_links, plain.keep_time) = (None, false, false);
    run(async {
        let db = JobDatabase::new();
        let mut job = plan_job("edit");
        let plan = Plan {
            operations: [edit, plain]
                .map(|edit| Operation::EditFile(edit.into()))
                .into(),
            ..(**job.plan.as_ref().unwrap()).clone()
        };
        job.plan = Some(plan.into());
        db.jobs.save(&job).await.unwrap();
        assert_eq!(db.jobs.get(&id("edit")).await.unwrap().plan, job.plan);
    });
}

#[test]
fn an_unreadable_plan_is_kept_and_the_derived_reason_is_not_stored_when_the_job_is_saved_again() {
    run(async {
        let db = JobDatabase::new();
        let original = Job {
            status: JobStatus::Running,
            started_at: Some(1),
            ..plan_job("corrupt")
        };
        let job = &original.id;
        db.jobs.save(&original).await.unwrap();
        let good: String = db.value("SELECT plan_json FROM jobs");
        db.execute(r#"UPDATE jobs SET plan_json = '{"schemaVersion": 9}'"#);
        let read = db.jobs.get(job).await.unwrap();
        assert!(read.not_resumable.is_some());
        // Startup marks it interrupted; the save must not drop the stored plan text.
        let status = JobStatus::Interrupted;
        db.jobs.save(&Job { status, ..read }).await.unwrap();
        let plan: String = db.value("SELECT plan_json FROM jobs");
        assert_eq!(plan, r#"{"schemaVersion": 9}"#);
        assert_eq!(
            db.value::<Option<String>>("SELECT not_resumable FROM jobs"),
            None
        );
        // A build that reads the plan again (simulated by restoring readable text) can resume the job.
        db.raw()
            .execute("UPDATE jobs SET plan_json = ?1", [good])
            .unwrap();
        let repaired = db.jobs.get(job).await.unwrap();
        assert_eq!(
            repaired,
            Job {
                status,
                ..original.clone()
            }
        );
        // An explicit reason (not derived from the row) is stored.
        let not_resumable = Some("its plugin is gone".to_owned());
        let gone = Job {
            not_resumable,
            ..repaired
        };
        db.jobs.save(&gone).await.unwrap();
        assert_eq!(db.jobs.get(job).await.unwrap(), gone);
    });
}

#[test]
fn every_kind_of_label_is_stored_structured_names_that_are_not_utf_8_included() {
    let plugin = |plugin_id: &str, command_id: Option<&str>, title: &str, items| JobLabel::Plugin {
        plugin_id: plugin_id.to_owned(),
        command_id: command_id.map(ToOwned::to_owned),
        title: title.into(),
        items,
    };
    let labels = [
        JobLabel::Copy {
            items: items(&[byte_name()], 1),
            target: None,
        },
        JobLabel::Move {
            items: items(&[name("a"), byte_name()], 12),
            target: Some(path("/backup/x")),
        },
        JobLabel::Delete {
            items: items(&[], 3),
        },
        JobLabel::Rename {
            items: items(&[name("a.txt")], 1),
            new_name: byte_name(),
        },
        JobLabel::NewFolder {
            items: items(&[name("new")], 1),
            target: path("/media"),
        },
        plugin(
            "archive-zip",
            Some("archive-zip.unpack"),
            "Unpack a.zip",
            None,
        ),
        plugin("checksum", None, "SHA-256", Some(items(&[], 2))),
        JobLabel::Upload {
            items: items(&[name("photos"), byte_name()], 5),
            target: path("/media/in"),
        },
        JobLabel::Text {
            text: "Copy 2 items".into(),
        },
    ];
    run(async {
        let db = JobDatabase::new();
        for label in labels {
            let job = labelled("j1", label);
            db.jobs.save(&job).await.unwrap();
            assert_eq!(db.jobs.get(&job.id).await.unwrap().label, job.label);
            let text = match &job.label {
                JobLabel::Text { .. } => "Copy 2 items",
                _ => "",
            };
            assert_eq!(db.value::<String>("SELECT label FROM jobs"), text);
            let stored: String = db.value("SELECT label_json FROM jobs");
            assert!(stored.starts_with(r#"{"schemaVersion":3,"#), "{stored}");
        }
    });
}

#[test]
fn labels_of_older_versions_are_read_and_an_unreadable_one_is_replaced_by_its_text() {
    run(async {
        let db = JobDatabase::new();
        let old = JobLabel::Text { text: "Old".into() };
        db.jobs.save(&labelled("j1", old.clone())).await.unwrap();
        let delete = JobLabel::Delete {
            items: items(&[name("a.txt")], 1),
        };
        for (version, expected) in [(1, delete.clone()), (2, delete), (99, old)] {
            let label = format!(
                r#"{{"schemaVersion":{version},"kind":"delete","items":{{"names":["a.txt"],"count":1}}}}"#
            );
            let update = "UPDATE jobs SET label_json = ?1";
            db.raw().execute(update, [label]).unwrap();
            assert_eq!(db.jobs.get(&id("j1")).await.unwrap().label, expected);
        }
    });
}

#[test]
fn upload_and_download_jobs_are_stored() {
    let upload = UploadRun {
        target: path("/media/in"),
        files: vec![UploadFileSpec {
            path: vec![name("photos"), byte_name()],
            size: 3,
        }],
        folders: vec![],
        conflict_policy: UploadConflictPolicy::Ask,
    };
    let download = DownloadRun {
        plugin_id: "archive-zip".to_owned(),
        operation_id: "pack".to_owned(),
        sources: vec![path("/media/in/photos"), path("/media/in/b.txt")],
        file_name: name("in.zip"),
        mime: "application/zip".to_owned(),
    };
    let upload = Job {
        status: JobStatus::Running,
        started_at: Some(2),
        ..create_upload_job(new_job("up", "alice", 1), &upload).unwrap()
    };
    let download = create_download_job(new_job("dl", "alice", 1), &download).unwrap();
    run(async {
        let db = JobDatabase::new();
        for job in [upload, download] {
            db.jobs.save(&job).await.unwrap();
            assert_eq!(db.jobs.get(&job.id).await.unwrap(), job);
        }
    });
}

#[test]
fn a_draft_of_version_1_is_a_clipboard_draft_and_a_plan_template_is_kept() {
    let transfer = JobDraft::Transfer(TransferDraft {
        mode: ClipboardMode::Cut,
        sources: vec![path("/media/a.txt")],
    });
    let template = JobDraft::PlanTemplate(PlanTemplateDraft {
        title: "Unpack a.zip".into(),
        plugin_id: "archive-zip".to_owned(),
        plugin_version: "1.1.0".to_owned(),
        operations: vec![TemplateOperation {
            operation_id: "unpack".to_owned(),
            input: json(r#"{"level":1}"#),
            inputs: vec![path("/media/a.zip")],
            declared_outputs: vec![vec![name("a")], vec![]],
        }],
        conflict_policy: ConflictPolicy::Skip,
    });
    run(async {
        let db = JobDatabase::new();
        let old = draft("old", transfer);
        db.jobs.save(&old).await.unwrap();
        assert_eq!(db.jobs.get(&old.id).await.unwrap(), old);
        // As version 1 stored it: no kind.
        let version_1 = concat!(
            r#"{"schemaVersion":1,"mode":"cut","#,
            r#""sources":[{"rootId":"media","segments":["a.txt"]}]}"#
        );
        db.execute(&format!("UPDATE jobs SET draft_json = '{version_1}'"));
        assert_eq!(db.jobs.get(&old.id).await.unwrap(), old);
        let template = draft("template", template);
        db.jobs.save(&template).await.unwrap();
        assert_eq!(db.jobs.get(&template.id).await.unwrap(), template);
    });
}
