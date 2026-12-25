//! The core's side of the process that asks plugin repositories (ADR-0047).

use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{
    ByteSource, IncomingStream, IndexAnswer, KillSignal, LinkEvent, LinkEvents, Logger,
    ManagedProcess, PluginRepositoryClient, ProcessLauncher, ProcessSpec, Program,
    RepositoryProblem, StartedProcess,
};
use fdash_application::repositories::IndexPackage;
use fdash_contracts::{
    Contract as _, RepositoryAnswer, RepositoryAnswerFailed, RepositoryRequest,
    RepositoryRequestDownload, RepositoryRequestReadIndex, Wire as _,
};
use fdash_core_api::wire::{
    index_package_to_dto, plugin_index_from_dto, repository_problem_from_dto,
};
use fdash_domain::DomainError;
use futures_util::{StreamExt as _, stream};
use tokio::time::timeout;

/// The argument that makes the core's executable a fetcher.
pub const FETCHER_ARGUMENT: &str = "--fdash-fetch-plugin";

/// How long the process may take for its answer. It gives up earlier itself and says why.
const ANSWER_LIMIT: Duration = Duration::from_secs(45);
/// How long a download may stand still.
const STALL_LIMIT: Duration = Duration::from_secs(30);

/// Starts one process for each request, which gets what it asks for over its link and has no other input. The
/// process is killed when it is silent for too long, and after its answer.
#[derive(Debug)]
pub struct ProcessRepositoryClient {
    launcher: Arc<dyn ProcessLauncher>,
    /// This executable.
    executable: String,
    logger: Arc<dyn Logger>,
    /// See `RepositoryRequest`.
    test_origin: Option<String>,
}

impl ProcessRepositoryClient {
    pub fn new(
        launcher: Arc<dyn ProcessLauncher>,
        executable: String,
        logger: Arc<dyn Logger>,
        test_origin: Option<String>,
    ) -> Self {
        Self {
            launcher,
            executable,
            logger,
            test_origin,
        }
    }

    fn ask(&self, request: &RepositoryRequest) -> Result<Fetching, RepositoryProblem> {
        let started = self.launcher.spawn(&ProcessSpec {
            program: Program::Executable(self.executable.clone()),
            args: vec![FETCHER_ARGUMENT.to_owned()],
            env: Vec::new(),
            same_group: false,
        });
        let logger = Arc::clone(&self.logger);
        let StartedProcess { process, events } = started.map_err(|error| {
            note(&logger, RepositoryProblem::Interrupted, &error.message);
            RepositoryProblem::Interrupted
        })?;
        process.send(request.to_json_text());
        Ok(Fetching {
            process,
            events,
            logger,
        })
    }
}

#[async_trait]
impl PluginRepositoryClient for ProcessRepositoryClient {
    async fn read_index(
        &self,
        url: &str,
        etag: Option<&str>,
    ) -> Result<IndexAnswer, RepositoryProblem> {
        let request = RepositoryRequest::ReadIndex(RepositoryRequestReadIndex {
            url: url.into(),
            etag: etag.map(Into::into),
            test_origin: self.test_origin.clone(),
        });
        let mut fetching = self.ask(&request)?;
        match fetching.answer().await? {
            (RepositoryAnswer::Index(answer), _) => Ok(IndexAnswer::Read {
                index: plugin_index_from_dto(answer.index),
                etag: answer.etag.and_then(|etag| etag.into_string().ok()),
            }),
            (RepositoryAnswer::Unchanged, _) => Ok(IndexAnswer::Unchanged),
            _ => Err(fetching.broken("It answered something else")),
        }
    }

    async fn download(&self, package: &IndexPackage) -> Result<ByteSource, RepositoryProblem> {
        let request = RepositoryRequest::Download(RepositoryRequestDownload {
            package: index_package_to_dto(package),
            test_origin: self.test_origin.clone(),
        });
        let mut fetching = self.ask(&request)?;
        match fetching.answer().await? {
            (RepositoryAnswer::Package(_), Some(stream)) => Ok(bytes(fetching, stream)),
            _ => Err(fetching.broken("It answered something else")),
        }
    }
}

/// A process at work. Dropping it kills the process: it has nothing to finish.
struct Fetching {
    process: Arc<dyn ManagedProcess>,
    events: LinkEvents,
    logger: Arc<dyn Logger>,
}

impl Drop for Fetching {
    fn drop(&mut self) {
        self.process.kill(KillSignal::Kill);
    }
}

impl Fetching {
    /// The answer, for a package with its stream.
    async fn answer(
        &mut self,
    ) -> Result<(RepositoryAnswer, Option<Box<dyn IncomingStream>>), RepositoryProblem> {
        let answer = timeout(ANSWER_LIMIT, self.unlimited_answer()).await;
        answer.unwrap_or_else(|_| {
            note(
                &self.logger,
                RepositoryProblem::Unreachable,
                "No answer in time",
            );
            Err(RepositoryProblem::Unreachable)
        })
    }

    async fn unlimited_answer(
        &mut self,
    ) -> Result<(RepositoryAnswer, Option<Box<dyn IncomingStream>>), RepositoryProblem> {
        let (mut named, mut stream) = (None, None);
        loop {
            match self.events.recv().await {
                Some(LinkEvent::Message(message, _)) => match RepositoryAnswer::parse(message) {
                    Ok(RepositoryAnswer::Package(package)) => named = Some(package),
                    Ok(RepositoryAnswer::Failed(failed)) => return Err(self.failed(&failed)),
                    Ok(answer) => return Ok((answer, None)),
                    Err(_) => return Err(self.broken("It answered something else")),
                },
                Some(LinkEvent::Stream(arrived)) => stream = Some(arrived),
                Some(LinkEvent::Invalid(problem)) => return Err(self.broken(&problem)),
                // How it ended follows.
                Some(LinkEvent::Disconnected) => {}
                Some(LinkEvent::Exited(_)) | None => return Err(self.broken("It ended")),
            }
            let is_named = |stream: &mut Box<dyn IncomingStream>| {
                let named = named.as_ref().map(|package| package.stream);
                named == Some(stream.id().into())
            };
            if let Some(stream) = stream.take_if(is_named)
                && let Some(package) = named.take()
            {
                return Ok((RepositoryAnswer::Package(package), Some(stream)));
            }
        }
    }

    /// Why the rest of a package did not come.
    async fn why(&mut self) -> RepositoryProblem {
        loop {
            match self.events.recv().await {
                Some(LinkEvent::Message(message, _)) => {
                    if let Ok(RepositoryAnswer::Failed(failed)) = RepositoryAnswer::parse(message) {
                        return self.failed(&failed);
                    }
                }
                Some(LinkEvent::Exited(_)) | None => return self.broken("It ended"),
                Some(_) => {}
            }
        }
    }

    fn failed(&self, failed: &RepositoryAnswerFailed) -> RepositoryProblem {
        let problem = repository_problem_from_dto(failed.problem);
        let detail = failed
            .detail
            .as_ref()
            .map(|detail| detail.to_string_lossy());
        note(&self.logger, problem, &detail.unwrap_or_default());
        problem
    }

    fn broken(&self, how: &str) -> RepositoryProblem {
        note(&self.logger, RepositoryProblem::Interrupted, how);
        RepositoryProblem::Interrupted
    }
}

/// The bytes of a package as they arrive. Each is there before its checksum is known: only the end says that all
/// were right.
fn bytes(fetching: Fetching, stream: Box<dyn IncomingStream>) -> ByteSource {
    let next = async |(mut fetching, mut stream): (Fetching, Box<dyn IncomingStream>)| {
        let chunk: Result<Bytes, DomainError> = match timeout(STALL_LIMIT, stream.next()).await {
            Ok(None) => return None,
            Ok(Some(Ok(chunk))) => return Some((Ok(chunk), Some((fetching, stream)))),
            Ok(Some(Err(_))) => {
                let why = timeout(STALL_LIMIT, fetching.why()).await;
                Err(why.unwrap_or(RepositoryProblem::Interrupted).into_error())
            }
            Err(_) => Err(fetching.broken("It stood still").into_error()),
        };
        Some((chunk, None))
    };
    let rest = stream::unfold(Some((fetching, stream)), move |state| async move {
        next(state?).await
    });
    rest.boxed()
}

fn note(logger: &Arc<dyn Logger>, problem: RepositoryProblem, detail: &str) {
    let fields = [
        ("problem", problem.as_str().into()),
        ("detail", detail.into()),
    ];
    logger.info("A plugin repository was asked without success", fields);
}
