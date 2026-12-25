//! Runs a plugin task in a sandbox process and reads its result.

use std::sync::Arc;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::thread;
use std::time::Duration;

use fdash_adapters::plugins::sandbox::{
    SANDBOX_HELLO_TIMEOUT, SANDBOX_STOP_GRACE, SandboxRuntime, handshake_refusal, sandbox_hello,
    start_sandbox,
};
use fdash_adapters::plugins::{HostCall, HostImports, PluginProcess, runtime_error};
use fdash_application::ports::{BlockingRoots, HttpClient, PluginHostExitReason};
use fdash_application::{Answer, Choice, ChoiceQuestion, Question};
use fdash_contracts::plugin_runtime::{
    self as runtime, ErrorCode, PluginError, RunContext, TaskRequest, TasksRunParams,
};
use fdash_contracts::{
    Json, PluginTaskOutput, Wire as _, WorkerJobPluginTask, WorkerToSupervisorResult,
    WorkerToSupervisorResultStatus,
};
use fdash_domain::{DomainError, DomainErrorCode};

use super::store_requests::serve_store;
use super::task_files::{TaskFiles, roots_scope};
use super::task_http::serve_http_fetch;
use super::throttled_progress::ThrottledProgress;
use crate::plugin_sandbox::{PluginTools, caller_of, plugin_log, start_runtime};
use crate::worker_runtime::JobContext;
use crate::worker_runtime::results::{cancelled, failed};

/// Runs a plugin task (brief 8.1, ADR-0013, ADR-0024): starts the plugin in a sandbox process of its
/// own, says `hello` with the context `task`, calls `tasks.run` and serves the host imports a task has:
/// `log`, `kv`, `settings`, read-only `files`, `job.progress`, `job.ask` and `http.fetch` to the hosts
/// of its network permission (made by the worker, brief 8.8). Cancelling the job sends `$/cancel`; the
/// supervisor's escalation kills worker and sandbox. The result has the plan and report as the plugin
/// returned them; the server validates and stores them.
pub(crate) fn run_plugin_task(
    job: &WorkerJobPluginTask,
    roots: &Arc<dyn BlockingRoots>,
    context: &Arc<JobContext>,
    tools: &PluginTools,
) -> WorkerToSupervisorResult {
    let (events, progress_due) = mpsc::channel();
    let imports = Arc::new(TaskImports {
        files: TaskFiles::new(
            roots_scope(Arc::clone(roots)),
            context.signal().clone(),
            Arc::new(|_| {}),
        )
        .with_writable_roots(&job.writable_roots),
        http: Arc::clone(&tools.http),
        network: job
            .network
            .iter()
            .map(|host| host.to_string_lossy().into_owned())
            .collect(),
        progress: ThrottledProgress::new(Arc::clone(context)),
        progress_due: events,
        context: Arc::clone(context),
    });
    match run(job, context, tools, &imports, &progress_due) {
        Ok(output) => WorkerToSupervisorResult {
            status: WorkerToSupervisorResultStatus::Succeeded,
            result: None,
            error: None,
            plugin_output: Some(output),
        },
        Err(error) if error.code == DomainErrorCode::Cancelled => cancelled(),
        Err(error) => failed(&error),
    }
}

fn run(
    job: &WorkerJobPluginTask,
    context: &Arc<JobContext>,
    tools: &PluginTools,
    imports: &Arc<TaskImports>,
    progress_due: &Receiver<Due>,
) -> Result<PluginTaskOutput, DomainError> {
    let runtime = start_runtime()?;
    let plugin = runtime.block_on(async {
        let imports = Arc::clone(imports) as _;
        let log = plugin_log(context);
        start_sandbox(&*tools.launcher, &job.plugin, &job.sandbox, imports, log)
    })?;
    let output = thread::scope(|scope| {
        let task = scope.spawn(|| {
            // Tells the end also when it panics.
            let _end = EndOfTask(imports.progress_due.clone());
            run_in(&runtime, &plugin, job, context)
        });
        send_late_progress(&imports.progress, progress_due);
        task.join()
    });
    imports.progress.flush();
    runtime.block_on(plugin.stop(SANDBOX_STOP_GRACE));
    match output {
        Ok(output) => output,
        Err(panic) => std::panic::resume_unwind(panic),
    }
}

fn run_in(
    runtime: &SandboxRuntime,
    plugin: &PluginProcess,
    job: &WorkerJobPluginTask,
    context: &JobContext,
) -> Result<PluginTaskOutput, DomainError> {
    let hello = &job.hello;
    let hello = sandbox_hello(
        &hello.host_version,
        &hello.sdk_versions,
        &hello.capabilities,
    );
    let answer = plugin.handshake(&hello, RunContext::Task, SANDBOX_HELLO_TIMEOUT);
    let answer = runtime.block_on(answer).map_err(|error| {
        let message = format!("The plugin could not start: {}", error.message);
        ended_or(plugin, || failure(plugin, message, "loadFailed"))
    })?;
    if let Some(refused) = handshake_refusal(plugin.plugin_id(), &answer, &hello) {
        return Err(refused);
    }
    if context.signal().is_cancelled() {
        return Err(job_cancelled());
    }
    let caller = caller_of(&job.caller)?;
    let run = plugin.call_until_done(&caller, context.signal(), |call| {
        let request = TaskRequest {
            task_id: job.task.task_name.clone(),
            input: job.task.input.clone(),
        };
        TasksRunParams { call, request }
    });
    let output = runtime.block_on(run).map_err(|error| {
        if error.code == DomainErrorCode::Cancelled || context.signal().is_cancelled() {
            return job_cancelled();
        }
        ended_or(plugin, || error)
    })?;
    Ok(PluginTaskOutput {
        plan: output.plan,
        report: output.report,
    })
}

/// A failure caused by the end of the sandbox (crash, protocol error) is reported as such.
fn ended_or(plugin: &PluginProcess, error: impl FnOnce() -> DomainError) -> DomainError {
    match plugin.end_reason() {
        None => error(),
        Some(PluginHostExitReason::ProtocolError) => {
            let problem = plugin.protocol_problem().unwrap_or_default();
            let message = format!("The plugin broke the protocol: {problem}");
            failure(plugin, message, "protocolError")
        }
        Some(_) => failure(plugin, "The plugin process ended unexpectedly", "crashed"),
    }
}

fn failure(plugin: &PluginProcess, message: impl Into<String>, reason: &str) -> DomainError {
    DomainError::new(DomainErrorCode::PluginError, message).with_details([
        ("pluginId", plugin.plugin_id().into()),
        ("reason", reason.into()),
    ])
}

fn job_cancelled() -> DomainError {
    DomainError::new(DomainErrorCode::Cancelled, "The job was cancelled")
}

/// What the thread of the job hears while the task runs.
#[derive(Debug)]
enum Due {
    /// Progress has to be sent after this time.
    Progress(Duration),
    Ended,
}

#[derive(Debug)]
struct EndOfTask(Sender<Due>);

impl Drop for EndOfTask {
    fn drop(&mut self) {
        // The receiver outlives the task.
        let _heard = self.0.send(Due::Ended);
    }
}

/// Sends the progress that was held back, until the task ends.
fn send_late_progress(progress: &ThrottledProgress, due: &Receiver<Due>) {
    // While progress waits for its time, no other is announced: only the end can come.
    let mut next = due.recv().map_err(|_| RecvTimeoutError::Disconnected);
    loop {
        next = match next {
            Ok(Due::Progress(wait)) => due.recv_timeout(wait),
            Err(RecvTimeoutError::Timeout) => {
                progress.flush_later();
                due.recv().map_err(|_| RecvTimeoutError::Disconnected)
            }
            Ok(Due::Ended) | Err(RecvTimeoutError::Disconnected) => return,
        };
    }
}

/// The host imports of a task.
#[derive(Debug)]
struct TaskImports {
    files: TaskFiles<'static>,
    http: Arc<dyn HttpClient>,
    network: Vec<String>,
    progress: ThrottledProgress,
    progress_due: Sender<Due>,
    context: Arc<JobContext>,
}

impl TaskImports {
    fn ask(&self, question: runtime::Question) -> Result<runtime::Answer, PluginError> {
        self.progress.flush();
        let choices = question.choices.into_iter();
        let answer = self.context.ask(Question::Choice(ChoiceQuestion {
            title: question.title,
            message: question.message,
            choices: choices
                .map(|choice| Choice {
                    id: choice.id,
                    label: choice.label,
                })
                .collect(),
            default_choice: question.default_choice,
        }));
        match answer {
            Some(Answer::Choice(choice)) => Ok(runtime::Answer {
                choice,
                form_values: None,
            }),
            _ => Err(runtime_error(ErrorCode::Cancelled, "The job was cancelled")),
        }
    }
}

impl HostImports for TaskImports {
    fn serve(&self, plugin: &PluginProcess, call: HostCall) -> Result<Json, PluginError> {
        if let Some(served) = self.files.serve(plugin, &call) {
            return served;
        }
        match call {
            HostCall::JobAsk(ask) => self.ask(ask.question).map(|answer| answer.to_json()),
            HostCall::HttpFetch(fetch) => {
                let signal = self.context.signal();
                serve_http_fetch(&fetch.request, &*self.http, &self.network, signal, plugin)
                    .map(|response| response.to_json())
            }
            call => serve_store(call, &self.context),
        }
    }

    fn hear(&self, call: HostCall) {
        if let HostCall::JobProgress(progress) = call
            && let Some(wait) = self.progress.update(&progress.update)
        {
            // The task has ended when nobody hears it; its last progress is sent then.
            let _heard = self.progress_due.send(Due::Progress(wait));
        }
    }
}
