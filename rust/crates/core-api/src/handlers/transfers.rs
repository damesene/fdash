//! Counterpart of `packages/core-api/src/handlers/transfer-handlers.ts`: starting upload jobs (ADR-0029)
//! and download jobs (ADR-0033). Their bytes travel on stream routes.

use fdash_application::JobView;
use fdash_application::use_cases::{CreateUploadOutcome, DownloadRequest};
use fdash_contracts::{
    CreateDownloadRequestDto, CreateUploadRequestConflictPolicy, CreateUploadRequestDto,
    CreateUploadResponseDto, CreateUploadResponseExists, CreateUploadResponseStarted,
    UploadFileDto,
};
use fdash_domain::{DomainError, UploadConflictPolicy, UploadFileSpec, UploadRun};

use super::{Handled, name};
use crate::dispatch::{Context, Input, Reply};
use crate::mapping::{map_values, view_to_job_dto};
use crate::wire::{count_to_dto, from_path_dto, paths_from_dto, segments_from_dto};

map_values!(policy_from_dto: CreateUploadRequestConflictPolicy => UploadConflictPolicy {
    Ask, Overwrite, Rename,
});

pub(super) async fn create_upload(api: &Context, mut input: Input) -> Handled {
    let body: CreateUploadRequestDto = input.body()?;
    let folders = body.folders.iter().map(|names| segments_from_dto(names));
    let run = UploadRun {
        target: from_path_dto(&body.target_dir)?,
        folders: folders.collect::<Result<_, DomainError>>()?,
        files: body
            .files
            .iter()
            .map(file_from_dto)
            .collect::<Result<_, _>>()?,
        conflict_policy: policy_from_dto(body.conflict_policy),
    };
    let uploads = &api.use_cases.create_upload_job;
    let answer = match uploads.execute(input.caller()?, run).await? {
        CreateUploadOutcome::Started(job) => {
            let job = view_to_job_dto(&JobView::from(*job));
            CreateUploadResponseDto::Started(CreateUploadResponseStarted { job })
        }
        CreateUploadOutcome::Exists(files) => {
            let files = files.into_iter().map(count_to_dto).collect();
            CreateUploadResponseDto::Exists(CreateUploadResponseExists { files })
        }
    };
    Ok(Reply::new(answer))
}

fn file_from_dto(file: &UploadFileDto) -> Result<UploadFileSpec, DomainError> {
    Ok(UploadFileSpec {
        path: segments_from_dto(&file.path)?,
        size: file.size,
    })
}

pub(super) async fn create_download(api: &Context, mut input: Input) -> Handled {
    let body: CreateDownloadRequestDto = input.body()?;
    let request = DownloadRequest {
        sources: paths_from_dto(&body.sources)?,
        plugin_id: body.plugin_id,
        operation_id: name(&body.operation_id).into_owned(),
    };
    let downloads = &api.use_cases.create_download_job;
    let job = downloads.execute(input.caller()?, request).await?;
    Ok(Reply::new(view_to_job_dto(&JobView::from(job))))
}
