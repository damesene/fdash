//! Counterpart of `plan-template.test.ts`. The limit of operations is in `tests/limits.rs`.

use std::sync::Arc;

use fdash_domain::{
    ConflictPolicy, Job, JobDraft, JobKind, JobLabel, JobStatus, Operation, Plan, PlanOrigin,
    PlanTemplateDraft, PluginOperation, TemplateOperation, consume_draft,
    create_template_draft_job, materialize_template,
};
use fdash_json::Json;

use crate::support::{job_id, names, new_job, path, paths, plan_id};

/// Unpacks an archive into the folder `outputs` below the one chosen at Start.
fn template(outputs: &[&str]) -> PlanTemplateDraft {
    let unpack = TemplateOperation {
        operation_id: "unpack".to_owned(),
        input: Json::Null,
        inputs: paths(&["/media/in/backup.zip"]),
        declared_outputs: vec![names(outputs)],
    };
    PlanTemplateDraft {
        title: "Unpack backup.zip".into(),
        plugin_id: "archive-zip".to_owned(),
        plugin_version: "1.1.0".to_owned(),
        operations: vec![unpack],
        conflict_policy: ConflictPolicy::Skip,
    }
}

fn label(command_id: Option<&str>) -> JobLabel {
    JobLabel::Plugin {
        plugin_id: "archive-zip".to_owned(),
        command_id: command_id.map(str::to_owned),
        title: "Unpack backup.zip".into(),
        items: None,
    }
}

fn unpack_into(output: &str) -> Operation {
    Operation::Plugin(PluginOperation {
        plugin_id: "archive-zip".to_owned(),
        operation_id: "unpack".to_owned(),
        input: Json::Null,
        inputs: paths(&["/media/in/backup.zip"]),
        declared_outputs: paths(&[output]),
    })
}

#[test]
fn wait_as_a_draft_job_labelled_as_the_plugins_with_their_title_and_the_command() {
    let command = "archive-zip.unpack";
    let template = template(&["backup"]);
    let job = create_template_draft_job(new_job("j1", 5), template.clone(), Some(command.into()));
    let job = job.expect("a draft");
    assert_eq!((job.kind, job.status), (JobKind::Plan, JobStatus::Draft));
    assert_eq!(job.label, label(Some(command)));
    assert_eq!(job.created_at, 5);
    let draft = JobDraft::PlanTemplate(template);
    assert_eq!(job.draft, Some(Arc::new(draft)));
}

#[test]
fn refuse_no_operations_and_an_empty_title() {
    let create = |template| create_template_draft_job(new_job("j1", 5), template, None);
    let without_operations = PlanTemplateDraft {
        operations: Vec::new(),
        ..template(&["backup"])
    };
    assert!(create(without_operations).is_err());
    let untitled = PlanTemplateDraft {
        title: " ".into(),
        ..template(&["backup"])
    };
    assert!(create(untitled).is_err());
}

#[test]
fn become_a_plugin_plan_with_the_outputs_below_the_folder_chosen_at_start() {
    let materialize = |outputs: &[&str]| {
        materialize_template(&template(outputs), plan_id("j1"), &path("/media/out"))
    };
    assert_eq!(materialize(&[]).operations, [unpack_into("/media/out")]);
    let plan = materialize(&["backup"]);
    let expected = Plan {
        id: plan_id("j1"),
        title: "Unpack backup.zip".into(),
        origin: PlanOrigin::Plugin {
            plugin_id: "archive-zip".to_owned(),
        },
        operations: vec![unpack_into("/media/out/backup")],
        conflict_policy: ConflictPolicy::Skip,
    };
    assert_eq!(plan, expected);
    assert!(plan.requires_confirmation());
    // Used up by its first start, like a cut draft.
    let job = create_template_draft_job(new_job("j1", 5), template(&["backup"]), None);
    let plan = Arc::new(plan);
    let queued: Job = consume_draft(&job.expect("a draft"), plan.clone(), 9).expect("a queued job");
    assert_eq!(
        (queued.id.clone(), queued.status),
        (job_id("j1"), JobStatus::Queued)
    );
    assert_eq!(queued.plan, Some(plan.clone()));
    assert_eq!(queued.label, label(None));
    assert!(consume_draft(&queued, plan, 10).is_err());
}
