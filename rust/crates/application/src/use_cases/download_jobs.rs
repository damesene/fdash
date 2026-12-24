//! Counterpart of `packages/application/src/use-cases/download-jobs.ts`.

use fdash_domain::{
    DomainError, DomainErrorCode, DownloadRun, Job, JobId, JobKind, NewJob, UserIdentity, VfsPath,
    create_download_job, download_file_name,
};

use crate::plugins::PluginDownloadRole;
use crate::ports::{AccessAction, DownloadFile};

/// What a download packs and which plugin operation packs it (ADR-0033).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DownloadRequest {
    pub sources: Vec<VfsPath>,
    pub plugin_id: String,
    pub operation_id: String,
}

use_case! {
    /// Creates a download of folders or several items as one file (ADR-0033): the user may read every
    /// item, each exists, and the chosen plugin is enabled and declares the download role for the
    /// operation. The job waits for its browser to fetch it (`OpenDownload`).
    CreateDownloadJob
}

impl CreateDownloadJob {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        request: DownloadRequest,
    ) -> Result<Job, DomainError> {
        let deps = &self.deps;
        for path in &request.sources {
            let action = AccessAction::Read;
            deps.check_path(identity, action, path).await?;
        }
        let role = self.role(&request).await?;
        for path in &request.sources {
            deps.resolver.provider(path).await?.stat(path).await?;
        }
        let run = DownloadRun {
            file_name: download_file_name(&request.sources, &role.extension)?,
            mime: role.mime,
            plugin_id: request.plugin_id,
            operation_id: request.operation_id,
            sources: request.sources,
        };
        let new = NewJob {
            id: JobId::parse(&deps.ids.next())?,
            owner_id: identity.id.clone(),
            now: deps.clock.now(),
        };
        let job = create_download_job(new, &run)?;
        deps.downloads.create_download(job, run).await
    }

    async fn role(&self, request: &DownloadRequest) -> Result<PluginDownloadRole, DomainError> {
        let operations = self.deps.plugins.operations().await?;
        let mut declared = operations.into_iter();
        let operation = declared.find(|operation| {
            operation.plugin_id == request.plugin_id
                && operation.operation_id == request.operation_id
        });
        let role = operation.and_then(|operation| operation.download);
        role.ok_or_else(|| {
            let message = "No enabled plugin offers this download format";
            DomainError::new(DomainErrorCode::NotFound, message).with_details([
                ("pluginId", request.plugin_id.as_str().into()),
                ("operationId", request.operation_id.as_str().into()),
            ])
        })
    }
}

use_case! {
    /// The browser fetches its download (ADR-0033): the job must be the user's and controllable by
    /// them, since fetching starts it. Answers the file whose bytes the response streams.
    OpenDownload
}

impl OpenDownload {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        id: &JobId,
    ) -> Result<DownloadFile, DomainError> {
        let deps = &self.deps;
        let own = deps.own_job(identity, id, AccessAction::Control).await?;
        if own.job.kind != JobKind::Download {
            let missing = DomainError::new(DomainErrorCode::NotFound, "Download not found");
            return Err(missing.with_details([("jobId", id.as_str().into())]));
        }
        deps.downloads.claim_download(id, &identity.id).await
    }
}
