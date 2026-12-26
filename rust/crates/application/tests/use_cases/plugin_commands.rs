//! The commands of plugins, one test for each kind of answer.

use fdash_application::JobView;
use fdash_application::plugins::{
    ManifestCommand, ManifestOperation, MessageLevel, PluginAction, PluginCommandContext,
    PluginCommandPlacement, PluginFormRequest, PluginManifestInfo, PluginPlanDraft,
    PluginPlanTemplate, ReportCell, ReportColumn, ReportTable,
};
use fdash_application::ports::{
    JobRepository as _, PlanStore as _, PluginGuestAnswer, PluginGuestCall,
};
use fdash_application::testing::{test_manifest, test_path as p};
use fdash_application::use_cases::{PluginCommandOutcome, PluginFormView};
use fdash_domain::{
    ConflictPolicy, DomainError, DomainErrorCode, EditPiece, EntryName, ExpectedFile, FileContent,
    FileEdit, FilePart, FormFieldKind, FormSchema, FormValue, Job, JobDraft, JobId, JobKind,
    JobLabel, JobLabelItems, JobStatus, JobTask, NewJob, NumberField, Operation, OutputKind, Plan,
    PlanOrigin, TemplateOperation, TextField, UserIdentity, create_plugin_task_job,
};
use fdash_json::{Json, WireText};

use super::plugin_core::{PluginCore, builtin, code, guest, plugin_error};

const COMMAND: &str = "checksum.sha256";

/// The plugin `checksum`, whose command answers `action`.
fn setup(action: PluginAction, capabilities: &[&str]) -> PluginCore {
    let mut manifest = PluginManifestInfo {
        version: "3.1.0".to_owned(),
        ..test_manifest("checksum")
    };
    let capabilities = capabilities.iter().map(|name| (*name).to_owned());
    manifest.capabilities.uses = capabilities.collect();
    manifest.contributes.commands = vec![ManifestCommand {
        id: COMMAND.to_owned(),
        title: "SHA-256".into(),
        placements: vec![PluginCommandPlacement::Palette],
        when: None,
        keys: Vec::new(),
        icon: None,
        variants: Vec::new(),
        category: None,
        page: None,
    }];
    manifest.contributes.operations = vec![ManifestOperation {
        id: "unpack".to_owned(),
        title: "Unpack".into(),
        output: OutputKind::Directory,
        form: None,
        download: None,
    }];
    let test = PluginCore::new([builtin(manifest)]);
    test.answer_with(move |_, _| Ok(PluginGuestAnswer::InvokeCommand(action.clone())));
    test
}

fn context() -> PluginCommandContext {
    PluginCommandContext {
        selection: vec![p("/media/docs/a.txt")],
        cwd: Some(p("/media/docs")),
        layout: "dual".to_owned(),
        pointer: "fine".to_owned(),
        ..PluginCommandContext::default()
    }
}

impl PluginCore {
    fn invoke(&self, command_id: &str) -> Result<PluginCommandOutcome, DomainError> {
        let invoke = &self.use_cases.invoke_plugin_command;
        self.run(invoke.execute(&(&self.owner).into(), "checksum", command_id, context()))
    }

    /// The command and context of the last call into the plugin.
    fn last_call(&self) -> (String, PluginCommandContext) {
        match self.calls.all().pop() {
            Some((plugin_id, PluginGuestCall::InvokeCommand(call))) if plugin_id == "checksum" => {
                (call.command_id, call.context)
            }
            other => panic!("not a command: {other:?}"),
        }
    }

    fn submit(
        &self,
        user: &UserIdentity,
        plugin_id: &str,
        form_id: &str,
        values: &[(&str, Json)],
    ) -> Result<PluginCommandOutcome, DomainError> {
        let values = Json::Object(values.iter().cloned().collect());
        let submit = &self.use_cases.submit_plugin_form;
        self.run(submit.execute(&user.into(), plugin_id, form_id, &values))
    }

    /// The form the command opens.
    fn open_form(&self) -> PluginFormView {
        match self.invoke(COMMAND) {
            Ok(PluginCommandOutcome::Form(form)) => form,
            other => panic!("not a form: {other:?}"),
        }
    }
}

fn refusal(action: PluginAction) -> Option<DomainErrorCode> {
    code(&setup(action, &["jobs.drafts"]).invoke(COMMAND))
}

fn start_task(label: Option<WireText>) -> PluginAction {
    PluginAction::StartTask {
        task_id: "hash".to_owned(),
        input: 1.into(),
        label,
    }
}

fn label(title: &str, items: Option<JobLabelItems>) -> JobLabel {
    JobLabel::Plugin {
        plugin_id: "checksum".to_owned(),
        command_id: Some(COMMAND.to_owned()),
        title: title.into(),
        items,
    }
}

#[test]
fn starts_a_task_as_a_job_with_the_version_of_the_plugin() {
    let test = setup(start_task(None), &[]);
    let Ok(PluginCommandOutcome::Task(started)) = test.invoke(COMMAND) else {
        panic!("not a task");
    };
    assert_eq!(test.last_call(), (COMMAND.to_owned(), context()));
    let jobs = test.core.scheduler.submitted.all();
    let [job] = jobs.as_slice() else {
        panic!("not one job: {jobs:?}");
    };
    assert_eq!(&started.job, job);
    assert_eq!(
        (job.kind, job.status),
        (JobKind::PluginTask, JobStatus::Queued)
    );
    assert_eq!(job.owner_id, test.owner.id);
    // No title of its own: its command's title from the manifest and the selection.
    let items = JobLabelItems {
        names: vec![EntryName::parse("a.txt").unwrap()],
        count: 1,
    };
    assert_eq!(job.label, label("SHA-256", Some(items)));
    let task = JobTask {
        plugin_id: "checksum".to_owned(),
        task_name: "hash".to_owned(),
        input: 1.into(),
        plugin_version: "3.1.0".to_owned(),
        is_quiet: false,
        device: None,
    };
    assert_eq!(job.task.as_deref(), Some(&task));
}

#[test]
fn labels_a_task_with_the_title_the_plugin_gives_it() {
    let test = setup(start_task(Some("SHA-256 of 1 file".into())), &[]);
    test.invoke(COMMAND).unwrap();
    let job = test.core.scheduler.submitted.all().pop().unwrap();
    assert_eq!(job.label, label("SHA-256 of 1 file", None));
}

fn make_folder(path: &str) -> PluginAction {
    PluginAction::SubmitPlan(PluginPlanDraft {
        title: "Make".into(),
        operations: vec![Operation::Mkdir { path: p(path) }],
        conflict_policy: ConflictPolicy::Skip,
    })
}

#[test]
fn stores_a_proposed_plan_for_the_preview_and_never_runs_it() {
    let test = setup(make_folder("/media/new"), &[]);
    let Ok(PluginCommandOutcome::Plan(stored)) = test.invoke(COMMAND) else {
        panic!("not a plan");
    };
    let plugin_id = "checksum".to_owned();
    assert_eq!(stored.plan.origin, PlanOrigin::Plugin { plugin_id });
    assert!(stored.plan.requires_confirmation());
    let plans = &test.core.plans;
    let found = test.run(plans.get(&stored.plan.id, &test.owner.id));
    assert_eq!(found, Ok(stored));
    assert!(test.core.scheduler.submitted.is_empty());
}

fn retag(path: &str) -> Operation {
    let expected = ExpectedFile {
        size: 1,
        mtime_ms: 1,
        parts: vec![FilePart {
            offset: 0,
            length: 1,
            sha256: [0; 32],
        }],
    };
    let pieces = vec![EditPiece::New { length: 3 }];
    let content = FileContent::new(*b"new");
    let edit = FileEdit::new(p(path), expected, pieces, content, Vec::new(), false);
    Operation::EditFile(Box::new(edit))
}

fn change_files(paths: &[&str]) -> PluginAction {
    PluginAction::SubmitPlan(PluginPlanDraft {
        title: "Change".into(),
        operations: paths.iter().map(|path| retag(path)).collect(),
        conflict_policy: ConflictPolicy::Skip,
    })
}

/// Of each edit of a plan: the names of its file, and whether the user agreed to separate them.
fn links(plan: &Plan) -> Vec<(Option<u64>, bool)> {
    let edits = plan.edits();
    edits
        .map(|(_, edit)| (edit.links, edit.may_separate_links))
        .collect()
}

#[test]
fn an_edit_tells_the_names_of_its_file_and_separates_them_only_when_chosen() {
    let action = change_files(&["/media/docs/a.txt", "/media/docs/b.txt", "/media/gone"]);
    let test = setup(action, &[]);
    test.core.media.seed_file("/docs/b.txt", "b");
    test.core.media.set_links("/docs/b.txt", 2);
    let submit = |separate_links: &[usize]| {
        let Ok(PluginCommandOutcome::Plan(stored)) = test.invoke(COMMAND) else {
            panic!("not a plan");
        };
        // One that is gone is left out by the job.
        let shown = [(Some(1), false), (Some(2), false), (None, false)];
        assert_eq!(links(&stored.plan), shown);
        assert!(stored.plan.requires_confirmation());
        let choices = fdash_domain::PlanChoices {
            separate_links: separate_links.iter().copied().collect(),
            ..fdash_domain::PlanChoices::default()
        };
        let submit = &test.use_cases.submit_plan;
        test.run(submit.execute(&test.owner, &stored.plan.id, &choices))
    };
    let chosen = |job: JobView| links(job.job.plan.as_deref().unwrap());
    let kept = chosen(submit(&[]).unwrap());
    assert_eq!(kept.get(1), Some(&(Some(2), false)));
    let separated = chosen(submit(&[1]).unwrap());
    assert_eq!(separated.get(1), Some(&(Some(2), true)));
    let unknown = code(&submit(&[3]));
    assert_eq!(unknown, Some(DomainErrorCode::ValidationError));
}

#[test]
fn refuses_to_edit_what_is_no_file() {
    let folder = refusal(change_files(&["/media/docs"]));
    assert_eq!(folder, Some(DomainErrorCode::ValidationError));
}

fn template(operation: &str, input: &str) -> PluginPlanTemplate {
    PluginPlanTemplate {
        title: "Unpack a.txt".into(),
        conflict_policy: ConflictPolicy::Skip,
        operations: vec![TemplateOperation {
            operation_id: operation.to_owned(),
            input: Json::Null,
            inputs: vec![p(input)],
            declared_outputs: vec![vec![EntryName::parse("a").unwrap()]],
        }],
    }
}

#[test]
fn creates_a_job_waiting_for_start_from_a_template() {
    let good = template("unpack", "/media/docs/a.txt");
    let action = PluginAction::CreateDraft(good.clone());
    let test = setup(action.clone(), &["jobs.drafts"]);
    let Ok(PluginCommandOutcome::Draft(draft)) = test.invoke(COMMAND) else {
        panic!("not a draft");
    };
    let job: &Job = &draft.job;
    assert_eq!(job.status, JobStatus::Draft);
    assert_eq!(job.label, label("Unpack a.txt", None));
    let Some(JobDraft::PlanTemplate(waiting)) = job.draft.as_deref() else {
        panic!("not a template: {job:?}");
    };
    assert_eq!(waiting.plugin_version, "3.1.0");
    assert_eq!(test.run(test.core.jobs.get(&job.id)).as_ref(), Ok(job));
    assert!(test.core.scheduler.submitted.is_empty());

    let undeclared = code(&setup(action, &[]).invoke(COMMAND));
    assert_eq!(undeclared, Some(DomainErrorCode::PluginError));
    let refused = |template| refusal(PluginAction::CreateDraft(template));
    let unknown = refused(template("pack", "/media/docs/a.txt"));
    assert_eq!(unknown, Some(DomainErrorCode::PluginError));
    let gone = refused(template("unpack", "/media/gone.zip"));
    assert_eq!(gone, Some(DomainErrorCode::NotFound));
    let empty = PluginPlanTemplate {
        operations: Vec::new(),
        ..good
    };
    assert_eq!(refused(empty), Some(DomainErrorCode::ValidationError));
}

#[test]
fn refuses_an_invalid_plan_undeclared_commands_and_disabled_plugins() {
    assert!(refusal(make_folder("/nowhere/x")).is_some());
    let test = setup(PluginAction::None, &[]);
    let undeclared = test.invoke("checksum.other");
    assert_eq!(code(&undeclared), Some(DomainErrorCode::NotFound));
    test.disable("checksum");
    let disabled = test.invoke(COMMAND);
    assert_eq!(code(&disabled), Some(DomainErrorCode::PluginError));
    assert!(test.calls.is_empty());
}

#[test]
fn passes_a_message_and_a_path_on_and_a_failure_as_an_error() {
    let (level, hello) = (MessageLevel::Info, WireText::from("Hi"));
    let message = PluginAction::ShowMessage {
        level,
        text: hello.clone(),
    };
    let shown = setup(message, &[]).invoke(COMMAND);
    assert_eq!(
        shown,
        Ok(PluginCommandOutcome::Message { level, text: hello })
    );
    let path = p("/media/docs/a.txt");
    let test = setup(PluginAction::OpenPath(path.clone()), &[]);
    let opened = test.invoke(COMMAND);
    assert_eq!(opened, Ok(PluginCommandOutcome::OpenPath(path)));
    test.answer_with(|_, _| Err(plugin_error("crashed")));
    let failed = test.invoke(COMMAND);
    assert_eq!(code(&failed), Some(DomainErrorCode::PluginError));
}

#[test]
fn gives_the_report_of_a_job_to_its_owner_only() {
    let test = setup(PluginAction::None, &[]);
    let new = NewJob {
        id: JobId::parse("job-1").unwrap(),
        owner_id: guest().id,
        now: 0,
    };
    let task = JobTask {
        plugin_id: "checksum".to_owned(),
        task_name: "hash".to_owned(),
        input: Json::Null,
        plugin_version: "1.0.0".to_owned(),
        is_quiet: false,
        device: None,
    };
    let job = create_plugin_task_job(new, task, label("Hash", None));
    let report = ReportTable {
        title: None,
        columns: vec![ReportColumn {
            id: "n".into(),
            title: "N".into(),
            kind: fdash_application::plugins::ColumnType::Number,
        }],
        rows: vec![[("n", ReportCell::Number(1.0))].into_iter().collect()],
    };
    let jobs = &test.core.jobs;
    test.run(jobs.save(&job)).unwrap();
    test.run(jobs.save_report(&job.id, &report)).unwrap();
    let read = |user: &UserIdentity| {
        let read = &test.use_cases.get_job_report;
        test.run(read.execute(user, &job.id))
    };
    assert_eq!(code(&read(&test.owner)), Some(DomainErrorCode::NotFound));
    assert_eq!(read(&guest()), Ok(report));
}

/// A form for `submit_command` whose name is `initial` at first.
fn ask(initial: Json, submit_command: &str) -> PluginAction {
    let name = TextField {
        min_length: Some(1),
        ..TextField::default()
    };
    let level = NumberField {
        whole: true,
        maximum: Some(9.0),
        ..NumberField::default()
    };
    let fields = [
        ("name", FormFieldKind::Text(name)),
        ("level", FormFieldKind::Number(level)),
    ];
    PluginAction::OpenForm(PluginFormRequest {
        title: "Pack".into(),
        schema: FormSchema {
            properties: fields
                .map(|(key, kind)| (key, kind.into()))
                .into_iter()
                .collect(),
            required: vec!["name".into()],
            ..FormSchema::default()
        },
        initial_values: Some(Json::Object([("name", initial)].into_iter().collect())),
        submit_command: submit_command.to_owned(),
        context: Some("k".into()),
    })
}

#[test]
fn answers_a_form_by_running_the_plugins_command_where_it_was_opened() {
    let test = setup(ask("a.zip".into(), COMMAND), &[]);
    let form = test.open_form();
    let name = |name: &str| ("name", FormValue::Text(name.into()));
    assert_eq!(form.values, [name("a.zip")].into_iter().collect());
    let submit = |values: &[_]| test.submit(&test.owner, "checksum", &form.id, values);
    // A refused answer leaves the form open; a valid one runs the command with values and context.
    let refused = submit(&[("name", "".into()), ("level", 12.into())]);
    assert_eq!(code(&refused), Some(DomainErrorCode::ValidationError));
    submit(&[("name", "b.zip".into()), ("level", 3.into())]).unwrap();
    let values = [name("b.zip"), ("level", FormValue::Number(3.0))];
    let expected = PluginCommandContext {
        form_values: Some(values.into_iter().collect()),
        form_context: Some("k".into()),
        ..context()
    };
    assert_eq!(test.last_call(), (COMMAND.to_owned(), expected));
    let again = submit(&[("name", "b.zip".into())]);
    assert_eq!(code(&again), Some(DomainErrorCode::NotFound));
}

#[test]
fn closes_a_cancelled_or_expired_form_and_refuses_the_answer_of_another() {
    let test = setup(ask("a.zip".into(), COMMAND), &[]);
    let refusal = |user: &UserIdentity, plugin_id: &str, form: &PluginFormView| {
        let values = [("name", "x".into())];
        code(&test.submit(user, plugin_id, &form.id, &values))
    };
    let gone = Some(DomainErrorCode::NotFound);
    let form = test.open_form();
    assert_eq!(refusal(&guest(), "checksum", &form), gone);
    assert_eq!(refusal(&test.owner, "other", &form), gone);
    let cancel = &test.use_cases.cancel_plugin_form;
    for _ in 0..2 {
        let cancelled = cancel.execute(&test.owner, "checksum", &form.id);
        test.run(cancelled).unwrap();
    }
    assert_eq!(refusal(&test.owner, "checksum", &form), gone);
    let form = test.open_form();
    test.core.clock.advance(31 * 60_000);
    assert_eq!(refusal(&test.owner, "checksum", &form), gone);
}

#[test]
fn refuses_a_form_with_invalid_values_or_for_an_undeclared_command() {
    let plugin_error = Some(DomainErrorCode::PluginError);
    assert_eq!(refusal(ask(3.into(), COMMAND)), plugin_error);
    assert_eq!(refusal(ask("a".into(), "checksum.other")), plugin_error);
}
