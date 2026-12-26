//! Plans (brief 9), built and kept on the server and submitted by id; the client can only leave operations
//! out.

use std::collections::BTreeSet;

use fdash_application::ports::StoredPlan;
use fdash_application::use_cases::{PlanChoices, PlanRequest};
use fdash_contracts::{
    CreateFolderPlanRequest, CreateFoldersPlanRequest, DeletePlanRequest, IdParams,
    RenamePlanRequest, SubmitJobRequest, TransferPlanRequest, TransferPlanRequestKind,
};
use fdash_domain::{DomainError, PlanId, TransferKind};

use super::Handled;
use crate::dispatch::{Context, Input, Reply};
use crate::mapping::{map_values, timestamp, view_to_job_dto};
use crate::wire::{
    conflict_policy_from_dto, count_from_dto, from_path_dto, from_segment_dto, paths_from_dto,
    plan_to_dto, segments_from_dto,
};

map_values!(kind_from_dto: TransferPlanRequestKind => TransferKind { Copy, Move });

fn reply(stored: &StoredPlan) -> Reply {
    let expires_at = timestamp(stored.expires_at);
    Reply::new(plan_to_dto(&stored.plan, Some(expires_at)))
}

async fn prepare(api: &Context, input: &Input, request: PlanRequest) -> Handled {
    let plans = &api.use_cases.prepare_plan;
    Ok(reply(&plans.execute(input.caller()?, request).await?))
}

pub(super) async fn transfer(api: &Context, mut input: Input) -> Handled {
    let body: TransferPlanRequest = input.body()?;
    let request = PlanRequest::Transfer {
        kind: kind_from_dto(body.kind),
        sources: paths_from_dto(&body.sources)?,
        target_dir: from_path_dto(&body.target_dir)?,
        conflict_policy: conflict_policy_from_dto(body.conflict_policy),
    };
    prepare(api, &input, request).await
}

pub(super) async fn create_folder(api: &Context, mut input: Input) -> Handled {
    let body: CreateFolderPlanRequest = input.body()?;
    let request = PlanRequest::CreateFolder {
        parent: from_path_dto(&body.parent)?,
        name: from_segment_dto(&body.name)?,
    };
    prepare(api, &input, request).await
}

pub(super) async fn create_folders(api: &Context, mut input: Input) -> Handled {
    let body: CreateFoldersPlanRequest = input.body()?;
    let parent = from_path_dto(&body.parent)?;
    let folders = body.folders.iter().map(|names| segments_from_dto(names));
    let folders = folders.collect::<Result<_, DomainError>>()?;
    prepare(api, &input, PlanRequest::CreateFolders { parent, folders }).await
}

pub(super) async fn rename(api: &Context, mut input: Input) -> Handled {
    let body: RenamePlanRequest = input.body()?;
    let request = PlanRequest::Rename {
        path: from_path_dto(&body.path)?,
        new_name: from_segment_dto(&body.new_name)?,
    };
    prepare(api, &input, request).await
}

pub(super) async fn delete(api: &Context, mut input: Input) -> Handled {
    let paths = paths_from_dto(&input.body::<DeletePlanRequest>()?.paths)?;
    prepare(api, &input, PlanRequest::Delete { paths }).await
}

pub(super) async fn get(api: &Context, mut input: Input) -> Handled {
    let id = PlanId::parse(&input.params::<IdParams>()?.id)?;
    let plan = api.use_cases.get_plan.execute(input.caller()?, &id);
    Ok(reply(&plan.await?))
}

pub(super) async fn discard(api: &Context, mut input: Input) -> Handled {
    let id = PlanId::parse(&input.params::<IdParams>()?.id)?;
    let discarded = api.use_cases.discard_plan.execute(input.caller()?, &id);
    discarded.await?;
    Ok(Reply::empty())
}

pub(super) async fn submit(api: &Context, mut input: Input) -> Handled {
    let body: SubmitJobRequest = input.body()?;
    let id = PlanId::parse(&body.plan_id)?;
    let indexes = |indexes: Option<Vec<u64>>| -> BTreeSet<usize> {
        let indexes = indexes.unwrap_or_default().into_iter();
        indexes.map(count_from_dto).collect()
    };
    let choices = PlanChoices {
        excluded: indexes(body.excluded_operations),
        separate_links: indexes(body.separate_hard_links),
    };
    let plans = &api.use_cases.submit_plan;
    let job = plans.execute(input.caller()?, &id, &choices).await?;
    Ok(Reply::new(view_to_job_dto(&job)))
}
