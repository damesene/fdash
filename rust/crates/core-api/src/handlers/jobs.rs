//! Counterpart of `packages/core-api/src/handlers/job-handlers.ts`: jobs (brief 9) and clipboard drafts
//! (brief 11.5), which are jobs too; clearing one is `discardJob`.

use fdash_application::{Answer, JobAnswer, JobView};
use fdash_contracts::{
    AddToDraftRequest, ClearFinishedJobsResponse, CreateDraftRequest, IdParams, JobAnswerDto,
    ListJobsQuery, ListJobsResponse, PasteDraftRequest, StartDraftRequest,
};
use fdash_domain::JobStatus;

use super::{Handled, job_id, name};
use crate::dispatch::{Context, Input, Reply};
use crate::mapping::{draft_mode_from_dto, report_to_dto, view_to_job_dto};
use crate::wire::{
    conflict_policy_from_dto, conflict_resolution_from_dto, count_to_dto, from_path_dto,
    paths_from_dto,
};

/// The answer that is the job itself.
fn reply(view: &JobView) -> Reply {
    Reply::new(view_to_job_dto(view))
}

pub(super) async fn create_draft(api: &Context, mut input: Input) -> Handled {
    let body: CreateDraftRequest = input.body()?;
    let sources = paths_from_dto(&body.sources)?;
    let mode = draft_mode_from_dto(body.kind);
    let drafts = &api.use_cases.create_draft;
    Ok(reply(
        &drafts.execute(input.caller()?, mode, sources).await?,
    ))
}

pub(super) async fn add_to_draft(api: &Context, mut input: Input) -> Handled {
    let sources = paths_from_dto(&input.body::<AddToDraftRequest>()?.sources)?;
    let id = job_id(&input.params::<IdParams>()?.id)?;
    let drafts = &api.use_cases.add_to_draft;
    Ok(reply(&drafts.execute(input.caller()?, &id, sources).await?))
}

pub(super) async fn paste_draft(api: &Context, mut input: Input) -> Handled {
    let body: PasteDraftRequest = input.body()?;
    let target = from_path_dto(&body.target_dir)?;
    let policy = conflict_policy_from_dto(body.conflict_policy);
    let id = job_id(&input.params::<IdParams>()?.id)?;
    let drafts = &api.use_cases.paste_draft;
    let job = drafts.execute(input.caller()?, &id, &target, policy);
    Ok(reply(&job.await?))
}

pub(super) async fn start_draft(api: &Context, mut input: Input) -> Handled {
    let body: StartDraftRequest = input.body()?;
    let target = from_path_dto(&body.target_dir)?;
    let policy = body.conflict_policy.map(conflict_policy_from_dto);
    let id = job_id(&input.params::<IdParams>()?.id)?;
    let drafts = &api.use_cases.start_draft;
    let job = drafts.execute(input.caller()?, &id, &target, policy);
    Ok(reply(&job.await?))
}

pub(super) async fn list(api: &Context, mut input: Input) -> Handled {
    let query: ListJobsQuery = input.query()?;
    // The contract allows statuses only.
    let statuses = query.status.map(|statuses| {
        let statuses = statuses.split(',');
        statuses
            .filter_map(JobStatus::from_text)
            .collect::<Vec<_>>()
    });
    let jobs = &api.use_cases.list_jobs;
    let jobs = jobs.execute(input.caller()?, statuses.as_deref()).await?;
    let jobs = jobs.iter().map(view_to_job_dto).collect();
    Ok(Reply::new(ListJobsResponse { jobs }))
}

pub(super) async fn get(api: &Context, mut input: Input) -> Handled {
    let id = job_id(&input.params::<IdParams>()?.id)?;
    let job = api.use_cases.get_job.execute(input.caller()?, &id);
    Ok(reply(&job.await?))
}

pub(super) async fn report(api: &Context, mut input: Input) -> Handled {
    let id = job_id(&input.params::<IdParams>()?.id)?;
    let reports = &api.use_cases.get_job_report;
    let report = reports.execute(input.caller()?, &id).await?;
    Ok(Reply::new(report_to_dto(report)))
}

pub(super) async fn cancel(api: &Context, mut input: Input) -> Handled {
    let id = job_id(&input.params::<IdParams>()?.id)?;
    let job = api.use_cases.cancel_job.execute(input.caller()?, &id);
    Ok(reply(&job.await?))
}

pub(super) async fn answer(api: &Context, mut input: Input) -> Handled {
    let answer = match input.body::<JobAnswerDto>()? {
        JobAnswerDto::ConflictAnswer(answer) => JobAnswer {
            question_id: name(&answer.question_id).into_owned(),
            answer: Answer::Conflict {
                resolution: conflict_resolution_from_dto(answer.resolution),
                apply_to_all: answer.apply_to_all,
            },
        },
        JobAnswerDto::ChoiceAnswer(answer) => JobAnswer {
            question_id: name(&answer.question_id).into_owned(),
            answer: Answer::Choice(answer.choice),
        },
    };
    let id = job_id(&input.params::<IdParams>()?.id)?;
    let jobs = &api.use_cases.answer_job;
    Ok(reply(&jobs.execute(input.caller()?, &id, answer).await?))
}

pub(super) async fn resume(api: &Context, mut input: Input) -> Handled {
    let id = job_id(&input.params::<IdParams>()?.id)?;
    let job = api.use_cases.resume_job.execute(input.caller()?, &id);
    Ok(reply(&job.await?))
}

pub(super) async fn retry(api: &Context, mut input: Input) -> Handled {
    let id = job_id(&input.params::<IdParams>()?.id)?;
    let job = api.use_cases.retry_job.execute(input.caller()?, &id);
    Ok(reply(&job.await?))
}

pub(super) async fn discard(api: &Context, mut input: Input) -> Handled {
    let id = job_id(&input.params::<IdParams>()?.id)?;
    let discarded = api.use_cases.discard_job.execute(input.caller()?, &id);
    discarded.await?;
    Ok(Reply::empty())
}

pub(super) async fn clear_finished(api: &Context, input: Input) -> Handled {
    let jobs = &api.use_cases.clear_finished_jobs;
    let removed = count_to_dto(jobs.execute(input.caller()?).await?);
    Ok(Reply::new(ClearFinishedJobsResponse { removed }))
}
