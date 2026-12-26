//! Runs a plan and keeps what it reports, like the store of a real job.

use std::collections::VecDeque;
use std::fmt;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use fdash_application::Question;
use fdash_application::ports::{BlockingRoots, CancelSource, Clock};
use fdash_application::testing::Recording;
use fdash_domain::{
    ConflictPolicy, ConflictResolution, DomainErrorCode, IntendedStep, JobFolder, JobId,
    JobProgress, JobStep, JobStepStatus, Operation, Plan, PlanId, PlanOrigin, RecordedOutcome,
    StepRef, VfsPath, ended_outcome,
};
use fdash_job_runtime::executor::{
    ConflictAnswer, ExecutionInput, ExecutionOutcome, ExecutionReporter, ExecutionStatus, Mounts,
    PluginOperationRunner, RecordedSteps, WhenCancelled, execute_plan,
};
use fdash_json::{Json, JsonObject};

use super::env::Env;

pub(crate) fn once(resolution: ConflictResolution) -> ConflictAnswer {
    ConflictAnswer {
        resolution,
        apply_to_all: false,
    }
}

pub(crate) fn for_all(resolution: ConflictResolution) -> ConflictAnswer {
    ConflictAnswer {
        resolution,
        apply_to_all: true,
    }
}

/// Whether the run goes on; `false` cuts it off there, as a killed worker would be.
type GoesOn<'a, T> = &'a (dyn Fn(&T) -> bool + Send + Sync);

/// For `on_intended` and `on_ended`: goes on.
pub(crate) fn always<T: ?Sized>(_: &T) -> bool {
    true
}

pub(crate) struct RunOptions<'a> {
    pub(crate) policy: ConflictPolicy,
    /// Every question after the last answer is cancelled.
    pub(crate) answers: Vec<ConflictAnswer>,
    /// Of an earlier attempt; `None` in a first one.
    pub(crate) recorded: Option<RecordedSteps>,
    pub(crate) verify_checksum: bool,
    pub(crate) cancel: CancelSource,
    /// Called with each question, while the job waits for its answer.
    pub(crate) on_asked: &'a (dyn Fn() + Send + Sync),
    /// Whether the store takes what is recorded before a step.
    pub(crate) records_steps: bool,
    /// Called before steps begin.
    pub(crate) on_intended: GoesOn<'a, [IntendedStep]>,
    /// Called after each reported step, before the report is stored.
    pub(crate) on_ended: GoesOn<'a, JobStep>,
    pub(crate) plugins: Option<&'a dyn PluginOperationRunner>,
    pub(crate) mounts: Mounts,
}

impl Default for RunOptions<'_> {
    fn default() -> Self {
        Self {
            policy: ConflictPolicy::Ask,
            answers: Vec::new(),
            recorded: None,
            verify_checksum: false,
            cancel: CancelSource::new(),
            on_asked: &|| (),
            records_steps: true,
            on_intended: &always,
            on_ended: &always,
            plugins: None,
            mounts: Mounts::new(),
        }
    }
}

/// What a plan reported, like the store of a real job.
#[derive(Debug)]
pub(crate) struct PlanRun {
    pub(crate) outcome: ExecutionOutcome,
    pub(crate) progress: Vec<JobProgress>,
    /// The temporary files of the started steps.
    pub(crate) partials: Vec<VfsPath>,
    pub(crate) steps: Vec<JobStep>,
    pub(crate) folders: Vec<JobFolder>,
    pub(crate) intended: Vec<IntendedStep>,
    pub(crate) questions: Vec<Question>,
    pub(crate) warnings: Vec<String>,
    /// What a store would answer a resume after this run.
    pub(crate) recorded: RecordedSteps,
}

impl PlanRun {
    pub(crate) fn succeeded(&self) -> bool {
        self.outcome.status == ExecutionStatus::Succeeded
    }

    pub(crate) fn failure(&self) -> Option<DomainErrorCode> {
        match &self.outcome.status {
            ExecutionStatus::Failed(error) => Some(error.code),
            _ => None,
        }
    }

    /// The detail `reason` of the error of a failed run.
    pub(crate) fn failure_reason(&self) -> Option<String> {
        let ExecutionStatus::Failed(error) = &self.outcome.status else {
            return None;
        };
        let details = error.details.as_ref()?;
        match details.get("reason")? {
            Json::Text(reason) => reason.as_str().map(str::to_owned),
            _ => None,
        }
    }

    pub(crate) fn skipped(&self) -> u64 {
        self.outcome.result.items_skipped.unwrap_or(0)
    }

    /// Reference and status of every step.
    pub(crate) fn ended(&self) -> Vec<(&str, JobStepStatus)> {
        let ended = |step: &'_ JobStep| step.status;
        let steps = self.steps.iter();
        steps
            .map(|step| (step.step_ref.as_str(), ended(step)))
            .collect()
    }
}

struct Reporter<'a> {
    options: &'a RunOptions<'a>,
    answers: Mutex<VecDeque<ConflictAnswer>>,
    is_cut: AtomicBool,
    progress: Recording<JobProgress>,
    partials: Recording<VfsPath>,
    steps: Recording<JobStep>,
    folders: Recording<JobFolder>,
    intended: Recording<IntendedStep>,
    questions: Recording<Question>,
    warnings: Recording<String>,
    recorded: Mutex<RecordedSteps>,
}

impl fmt::Debug for Reporter<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.debug_struct("Reporter").finish_non_exhaustive()
    }
}

impl Reporter<'_> {
    fn is_cut(&self) -> bool {
        self.is_cut.load(Ordering::SeqCst)
    }

    fn cut(&self) {
        self.is_cut.store(true, Ordering::SeqCst);
        self.options.cancel.cancel();
    }

    fn record(&self, step_ref: &StepRef, outcome: RecordedOutcome) {
        let mut recorded = self.recorded.lock().unwrap();
        recorded.insert(step_ref.clone(), outcome);
    }
}

impl ExecutionReporter for Reporter<'_> {
    fn progress(&self, progress: &JobProgress) {
        self.progress.push(progress.clone());
    }

    fn step_started(&self, _: &StepRef, _: Option<&VfsPath>, partial: Option<&VfsPath>) {
        if let Some(partial) = partial {
            self.partials.push(partial.clone());
        }
    }

    fn step_done(&self, step: &JobStep) {
        if self.is_cut() {
            return;
        }
        if !(self.options.on_ended)(step) {
            self.cut();
            return;
        }
        self.steps.push(step.clone());
        let mut recorded = self.recorded.lock().unwrap();
        let begun = match recorded.get(&step.step_ref) {
            Some(RecordedOutcome::Started { intent, .. }) => Some(intent),
            _ => None,
        };
        if let Some(outcome) = ended_outcome(step, begun) {
            recorded.insert(step.step_ref.clone(), outcome);
        }
    }

    fn folder_changed(&self, folder: &JobFolder) {
        self.folders.push(folder.clone());
    }

    fn steps_intended(&self, steps: &[IntendedStep], _: WhenCancelled) -> bool {
        if self.is_cut() || !self.options.records_steps {
            return false;
        }
        for step in steps {
            self.intended.push(step.clone());
            let (target, intent) = (step.target.clone(), step.intent.clone());
            self.record(&step.step_ref, RecordedOutcome::Started { target, intent });
        }
        if !(self.options.on_intended)(steps) {
            self.cut();
        }
        true
    }

    fn ask(&self, question: Question) -> Option<ConflictAnswer> {
        self.questions.push(question);
        (self.options.on_asked)();
        self.answers.lock().unwrap().pop_front()
    }

    fn warn(&self, message: &str, _: Option<JsonObject>) {
        self.warnings.push(message.to_owned());
    }
}

pub(crate) fn plan_of(operations: Vec<Operation>, conflict_policy: ConflictPolicy) -> Plan {
    Plan {
        id: PlanId::parse("plan-1").unwrap(),
        title: "Test".into(),
        origin: PlanOrigin::Core,
        operations,
        conflict_policy,
    }
}

/// Runs a plan and keeps what it reported.
pub(crate) fn run_plan(env: &Env, operations: Vec<Operation>, options: RunOptions<'_>) -> PlanRun {
    run_on(&*env.roots, &*env.clock, operations, options)
}

/// [`run_plan`] on any roots.
pub(crate) fn run_on(
    roots: &dyn BlockingRoots,
    clock: &dyn Clock,
    operations: Vec<Operation>,
    mut options: RunOptions<'_>,
) -> PlanRun {
    let answers = std::mem::take(&mut options.answers);
    let continues = options.recorded.is_some();
    let recorded = options.recorded.take().unwrap_or_default();
    let reporter = Reporter {
        options: &options,
        answers: Mutex::new(answers.into()),
        is_cut: AtomicBool::new(false),
        progress: Recording::default(),
        partials: Recording::default(),
        steps: Recording::default(),
        folders: Recording::default(),
        intended: Recording::default(),
        questions: Recording::default(),
        warnings: Recording::default(),
        recorded: Mutex::new(recorded.clone()),
    };
    let outcome = execute_plan(&ExecutionInput {
        job_id: &JobId::parse("job-1").unwrap(),
        plan: &plan_of(operations, options.policy),
        roots,
        recorded_steps: &recorded,
        continues,
        signal: &options.cancel.signal(),
        reporter: &reporter,
        clock,
        verify_checksum: options.verify_checksum,
        mounts: &options.mounts,
        plugins: options.plugins,
    });
    PlanRun {
        outcome,
        progress: reporter.progress.take(),
        partials: reporter.partials.take(),
        steps: reporter.steps.take(),
        folders: reporter.folders.take(),
        intended: reporter.intended.take(),
        questions: reporter.questions.take(),
        warnings: reporter.warnings.take(),
        recorded: reporter.recorded.into_inner().unwrap(),
    }
}
