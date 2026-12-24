//! Counterpart of the upload parts of `packages/core-api/src/streams/stream-handlers.ts`,
//! `apps/server/src/transport/http/routes/upload-route.ts`, `upload-job-routes.ts` and
//! `plugin-package-routes.ts`. Each upload runs in a task of its own; a browser that goes away mid-file
//! ends it, because the bytes fail then.

use std::sync::{Arc, Mutex, PoisonError};

use fdash_application::JobView;
use fdash_application::ports::{ByteSource, CancelSource, PluginPackageUpload};
use fdash_application::use_cases::{UploadConflict, UploadRequest};
use fdash_contracts::{
    EntryDto, InstallPluginQuery, Route, SendUploadFileParams, UploadFileResponse, UploadQuery,
    UploadQueryConflict,
};
use fdash_domain::{DomainError, DomainErrorCode, decode_segment};
use futures_util::StreamExt as _;

use super::failed;
use super::request::StreamRequest;
use super::response::StreamResponse;
use super::upload_attempts::{Attempt, run_remembered};
use crate::dispatch::{Context, Input, Reply, idempotency_key, idempotency_scope};
use crate::handlers::job_id;
use crate::mapping::{map_values, path_from_query, staged_to_dto, to_entry_dto, view_to_job_dto};

map_values!(conflict_from_dto: UploadQueryConflict => UploadConflict { Fail, Overwrite, Rename });

/// A checked upload request with its bytes.
struct Upload {
    input: Input,
    data: ByteSource,
    /// Cancelled when the client goes away before the end of its body.
    gone: CancelSource,
    /// The `Content-Length`; absent for a chunked body.
    length: Option<u64>,
}

/// Runs `work` with the checked request and answers what it says.
async fn serve<F>(
    api: &Arc<Context>,
    request: StreamRequest,
    work: impl FnOnce(Arc<Context>, Upload) -> F,
) -> StreamResponse
where
    F: Future<Output = Result<Reply, DomainError>> + Send + 'static,
{
    let route: &'static Route = request.route.route;
    let length = request.content_length();
    let answered = async {
        let (input, data) = request.prepared(api).await?;
        let gone = CancelSource::new();
        let source = gone.clone();
        let data = data.inspect(move |chunk| {
            if chunk.is_err() {
                source.cancel();
            }
        });
        let upload = Upload {
            input,
            data: data.boxed(),
            gone,
            length,
        };
        let reply = api.to_the_end(work(Arc::clone(api), upload)).await?;
        api.written(route, reply)
    };
    match answered.await {
        Ok(answer) => StreamResponse::json(answer),
        Err(error) => failed(api, &error),
    }
}

/// `PUT /fs/upload` (F-19): writes one file, at most once per idempotency key (ADR-0017). The body of a
/// repeated request is not read.
pub(super) async fn upload(api: &Arc<Context>, request: StreamRequest) -> StreamResponse {
    let route = request.route.route;
    let work = async move |api: Arc<Context>, upload: Upload| write_file(&api, route, upload).await;
    serve(api, request, work).await
}

async fn write_file(
    api: &Arc<Context>,
    route: &Route,
    upload: Upload,
) -> Result<Reply, DomainError> {
    let Upload {
        mut input,
        data,
        gone,
        length,
    } = upload;
    let key = idempotency_key(input.idempotency_key.take())?;
    let fingerprint = input.fingerprint();
    let query: UploadQuery = input.query()?;
    let dir = path_from_query(&query.dir)?;
    let name = query.name.as_str().ok_or_else(|| {
        DomainError::new(
            DomainErrorCode::InvalidName,
            "The name is not valid Unicode",
        )
    })?;
    let caller = input.caller()?.clone();
    let scope = idempotency_scope(&caller, route);
    let request = UploadRequest {
        dir,
        name: decode_segment(name)?,
        data,
        conflict: query
            .conflict
            .map_or(UploadConflict::Fail, conflict_from_dto),
        signal: Some(gone.signal()),
        expected_bytes: length,
    };
    let write = {
        let api = Arc::clone(api);
        async move |request: UploadRequest| {
            let entry = api.use_cases.upload_file.execute(&caller, request).await?;
            Ok::<EntryDto, DomainError>(to_entry_dto(&entry))
        }
    };
    let Some(key) = key else {
        return Ok(Reply::new(write(request).await?));
    };
    // Only a finished upload is remembered (P-7). A failed one changed nothing (its temporary file is
    // gone), and its cause may be this attempt's own (a dropped body, a full disk), so a retry with the
    // same key must write again instead of replaying it. The request stays here until its turn.
    let waiting = Arc::new(Mutex::new(Some(request)));
    let write = Arc::new(write);
    let entry = run_remembered(|| async {
        let (request, write) = (Arc::clone(&waiting), Arc::clone(&write));
        let work = async move {
            let request = request
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .take();
            match request {
                Some(request) => write(request).await,
                None => Err(DomainError::new(
                    DomainErrorCode::IoError,
                    "The upload was already read",
                )),
            }
        };
        match api.uploads.run(&scope, &key, &fingerprint, work).await {
            Ok(Ok(entry)) => Attempt::Done(Ok(entry)),
            Ok(Err(error)) => {
                let waiting = waiting.lock().unwrap_or_else(PoisonError::into_inner);
                let ran = waiting.is_none();
                Attempt::Failed { error, ran }
            }
            Err(error) => Attempt::Done(Err(error)),
        }
    });
    Ok(Reply::new(entry.await?))
}

/// `PUT /jobs/:id/files/:index`: one file of an upload job (ADR-0029). The `Content-Length` must be the
/// file's announced size.
pub(super) async fn upload_job_file(api: &Arc<Context>, request: StreamRequest) -> StreamResponse {
    let work = async |api: Arc<Context>, upload: Upload| {
        let Upload {
            mut input,
            data,
            gone,
            length,
        } = upload;
        let params: SendUploadFileParams = input.params()?;
        let id = job_id(&params.id)?;
        // The contract allows digits only; more than the target holds is no file of the job.
        let index = params.index.parse().unwrap_or(usize::MAX);
        let files = &api.use_cases.send_upload_file;
        let job = files.execute(input.caller()?, &id, index, data, gone.signal(), length);
        let job = view_to_job_dto(&JobView::from(job.await?));
        Ok(Reply::new(UploadFileResponse { job }))
    };
    serve(api, request, work).await
}

/// `POST /plugins`: stages a package and answers what it asks for (OQ-4).
pub(super) async fn plugin_package(api: &Arc<Context>, request: StreamRequest) -> StreamResponse {
    let work = async |api: Arc<Context>, upload: Upload| {
        let mut input = upload.input;
        let name = input.query::<InstallPluginQuery>()?.name;
        let package = PluginPackageUpload {
            file_name: name.to_string_lossy().into_owned(),
            size_bytes: upload.length,
            data: upload.data,
        };
        let packages = &api.use_cases.stage_plugin_install;
        let staged = packages.execute(input.caller()?, package).await?;
        Ok(Reply::new(staged_to_dto(&staged)))
    };
    serve(api, request, work).await
}
