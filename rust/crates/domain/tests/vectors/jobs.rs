//! Jobs: their labels, their states, drafts, templates and retries.

use std::sync::Arc;

use fdash_domain::{
    JobStatus, RecordedStep, RootKey, add_to_draft, build_retry_plan, carried_steps,
    check_retryable, consume_draft, create_draft_job, create_plan_job, create_template_draft_job,
    mark_retried, materialize_template, plan_label, transition_job,
};
use fdash_json::Json;

use crate::calls::replay;
use crate::files::text;
use crate::read::{arguments, flag, index, items, nullable, path, paths, plan, plan_id, value};
use crate::read_job::{error, job, job_id, label, mode, new_job, template};
use crate::steps::recorded;
use crate::write::{ToJson, object, some};

#[test]
fn jobs_are_treated_as_in_typescript() {
    replay("domain/jobs.jsonl", answer);
}

fn is_case_sensitive(key: &RootKey) -> bool {
    key.as_str() != "backup"
}

fn answer(function: &str, input: &Json) -> Json {
    match function {
        "planLabel" => plan_label(&plan(input)).json(),
        "createPlanJob" => {
            let [run, own_label] = arguments(input);
            create_plan_job(new_job(), Arc::new(plan(run)), nullable(own_label, label)).json()
        }
        "createDraftJob" => {
            let [transfer, sources] = arguments(input);
            create_draft_job(
                new_job(),
                mode(transfer),
                &paths(sources),
                is_case_sensitive,
            )
            .json()
        }
        "addToDraft" => {
            let [draft, sources] = arguments(input);
            add_to_draft(&job(draft), &paths(sources), is_case_sensitive).json()
        }
        "consumeDraft" => {
            let [draft, run] = arguments(input);
            consume_draft(&job(draft), Arc::new(plan(run)), 2_000).json()
        }
        "transitionJob" => {
            let [before, to, failed] = arguments(input);
            let to = value(JobStatus::from_text, to);
            transition_job(&job(before), to, 2_000, flag(failed).then(disk_is_gone)).json()
        }
        "jobStatuses" => {
            let status = value(JobStatus::from_text, input);
            object([
                ("next", some(status.next())),
                ("terminal", some(&status.is_terminal())),
                ("active", some(&status.is_active())),
            ])
        }
        "createTemplateDraftJob" => {
            let [draft, command] = arguments(input);
            create_template_draft_job(new_job(), template(draft), nullable(command, text)).json()
        }
        "materializeTemplate" => {
            let [draft, target] = arguments(input);
            materialize_template(&template(draft), plan_id("plan-3"), &path(target)).json()
        }
        "checkRetryable" => check_retryable(&job(input)).cloned().json(),
        "buildRetryPlan" => {
            let [failed, done] = arguments(input);
            let done = items(done).iter().map(index).collect();
            build_retry_plan(&plan(failed), plan_id("plan-4"), &done).json()
        }
        "carriedSteps" => {
            let [failed, done, begun] = arguments(input);
            let done = items(done).iter().map(index).collect();
            let begun: Vec<_> = items(begun)
                .iter()
                .map(recorded)
                .filter_map(RecordedStep::into_begun)
                .collect();
            carried_steps(&plan(failed), &done, &begun).json()
        }
        "markRetried" => mark_retried(&job(input), job_id("job-2")).json(),
        _ => panic!("unknown function {function}"),
    }
}

fn disk_is_gone() -> fdash_domain::DomainError {
    let json = r#"{"code":"IO_ERROR","message":"The disk is gone","details":{"reason":"EIO"}}"#;
    error(&Json::parse(json).expect("valid JSON"))
}
