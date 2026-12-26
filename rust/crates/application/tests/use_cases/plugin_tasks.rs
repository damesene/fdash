//! Tasks that a plugin's page starts (ADR-0045).

use fdash_application::JobView;
use fdash_application::testing::test_manifest;
use fdash_application::use_cases::{MAX_TASK_INPUT_BYTES, MAX_TASK_INPUT_LEVELS};
use fdash_domain::{
    DomainError, DomainErrorCode, JobKind, JobLabel, JobReport, JobResult, JobStatus, PlanId,
};
use fdash_json::{Json, JsonObject, WireText};

use super::plugin_core::{PluginCore, builtin, code};

fn setup(capabilities: &[&str]) -> PluginCore {
    let mut manifest = test_manifest("shelf");
    "2.0.0".clone_into(&mut manifest.version);
    manifest.name = "Shelf".into();
    manifest.capabilities.uses = capabilities.iter().map(|name| (*name).to_owned()).collect();
    PluginCore::new([builtin(manifest)])
}

impl PluginCore {
    fn start(&self, title: Option<WireText>) -> Result<JobView, DomainError> {
        self.start_with(7.into(), title)
    }

    fn start_with(&self, input: Json, title: Option<WireText>) -> Result<JobView, DomainError> {
        let start = &self.use_cases.start_plugin_task;
        let task = "scan".to_owned();
        self.run(start.execute(&(&self.owner).into(), "shelf", task, input, title))
    }
}

fn label(title: &str) -> JobLabel {
    JobLabel::Plugin {
        plugin_id: "shelf".to_owned(),
        command_id: None,
        title: title.into(),
        items: None,
    }
}

#[test]
fn a_described_screen_starts_tasks_without_the_capability_of_frames() {
    setup(&["screens"]).start(None).unwrap();
}

#[test]
fn starts_a_quiet_job_of_the_user() {
    let test = setup(&["frame.tasks"]);
    let started = test.start(Some("Reading 3 folders".into())).unwrap();
    assert_eq!(
        test.core.scheduler.submitted.all(),
        std::slice::from_ref(&started.job)
    );
    let job = started.job;
    assert_eq!(
        (job.kind, job.status, &job.owner_id),
        (JobKind::PluginTask, JobStatus::Queued, &test.owner.id)
    );
    assert_eq!(job.label, label("Reading 3 folders"));
    let task = job.task.unwrap();
    assert_eq!(
        (&*task.plugin_id, &*task.task_name, &*task.plugin_version),
        ("shelf", "scan", "2.0.0")
    );
    assert_eq!((&task.input, task.is_quiet), (&7.into(), true));
    // Without a title of its own the job is named after the plugin.
    assert_eq!(test.start(None).unwrap().job.label, label("Shelf"));
}

#[test]
fn is_refused_without_the_capability_and_for_a_plugin_that_is_off() {
    let test = setup(&["frame.state"]);
    let refused = Some(DomainErrorCode::PermissionDenied);
    assert_eq!(code(&test.start(None)), refused);
    let test = setup(&["frame.tasks"]);
    test.disable("shelf");
    assert_eq!(code(&test.start(None)), Some(DomainErrorCode::PluginError));
    assert!(test.core.scheduler.submitted.is_empty());
}

/// `levels` lists and objects inside each other, in turn.
fn nested(levels: usize) -> Json {
    (0..levels).fold(Json::Null, |inner, level| {
        if level % 2 == 0 {
            return Json::List(vec![1.into(), inner]);
        }
        Json::Object(JsonObject::from_iter([("a", inner)]))
    })
}

#[test]
fn an_input_that_is_too_large_or_too_deep_is_refused() {
    let test = setup(&["frame.tasks"]);
    // With its quotes; `é` has two bytes.
    let sized = |bytes: usize| Json::from("é".repeat(bytes / 2 - 1));
    for input in [sized(MAX_TASK_INPUT_BYTES), nested(MAX_TASK_INPUT_LEVELS)] {
        assert!(test.start_with(input, None).is_ok());
    }
    assert_eq!(test.core.scheduler.submitted.len(), 2);
    let too_large = (
        sized(MAX_TASK_INPUT_BYTES + 2),
        "maxBytes",
        MAX_TASK_INPUT_BYTES,
    );
    let too_deep = (
        nested(MAX_TASK_INPUT_LEVELS + 1),
        "maxLevels",
        MAX_TASK_INPUT_LEVELS,
    );
    for (input, name, most) in [too_large, too_deep] {
        let refused = test.start_with(input, None).unwrap_err();
        assert_eq!(refused.code, DomainErrorCode::ValidationError);
        let details = refused.details.unwrap();
        assert_eq!(details.get(name).unwrap().to_text(), most.to_string());
    }
    assert_eq!(test.core.scheduler.submitted.len(), 2);
}

#[test]
fn a_quiet_job_is_spent_once_it_ended_well_and_left_nothing() {
    let mut job = setup(&["frame.tasks"]).start(None).unwrap().job;
    let spent = JobStatus::ALL.iter().copied().filter(|status| {
        job.status = *status;
        job.is_spent()
    });
    let spent: Vec<_> = spent.collect();
    assert_eq!(spent, [JobStatus::Succeeded, JobStatus::Cancelled]);
    job.status = JobStatus::Succeeded;
    let plan = JobResult {
        plan_id: Some(PlanId::parse("plan-1").unwrap()),
        ..JobResult::default()
    };
    let report = JobResult {
        report: Some(JobReport {
            title: None,
            rows: 1,
        }),
        ..JobResult::default()
    };
    for (result, is_spent) in [(plan, false), (report, false), (JobResult::default(), true)] {
        job.result = Some(result);
        assert_eq!(job.is_spent(), is_spent);
    }
}
