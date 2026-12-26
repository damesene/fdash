//! The checks of a plan that need no I/O, made before it is previewed or run.

use std::collections::{HashMap, HashSet};
use std::fmt;

use fdash_json::{Json, from_integer};

use crate::errors::{DomainError, DomainErrorCode};
use crate::file_edit::FileEdit;
use crate::file_edit_rules::{MAX_PLAN_EDIT_BYTES, problems_of};
use crate::mount::{mount_chain, path_lineage};
use crate::operation::{Operation, OutputKind, PluginOperation};
use crate::path_key::{path_contains, path_key};
use crate::plan::Plan;
use crate::root::RootCapabilities;
use crate::vfs_path::{RootKey, VfsPath};

/// What the validator needs to know about the world. No I/O happens here.
#[derive(Clone, Copy)]
pub struct PlanValidationContext<'a> {
    /// Every root the plan touches, by [`VfsPath::root_key`], mounted roots included (read-only in
    /// v1).
    pub roots: &'a HashMap<RootKey, RootCapabilities>,
    /// Whether the outputs of a plugin's operation (plugin id, operation id) are files (a new
    /// archive) or directories (a folder to unpack into), from the plugin's manifest; `None` for an
    /// unknown operation.
    pub plugin_output_kind: &'a dyn Fn(&str, &str) -> Option<OutputKind>,
    /// Maximum size of `WriteFile` content and of the new bytes of an edit.
    pub max_write_file_bytes: u64,
}

impl fmt::Debug for PlanValidationContext<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("PlanValidationContext")
            .field("roots", &self.roots)
            .field("max_write_file_bytes", &self.max_write_file_bytes)
            .finish_non_exhaustive()
    }
}

impl PlanValidationContext<'_> {
    /// Unknown roots are reported separately; here they count as case-sensitive.
    fn is_case_sensitive(&self, path: &VfsPath) -> bool {
        self.roots
            .get(path.root_key())
            .is_none_or(|root| root.case_sensitive)
    }

    fn key(&self, path: &VfsPath) -> String {
        path_key(path, self.is_case_sensitive(path))
    }

    /// True when `target` is `path` itself or one of the items `path` depends on.
    fn is_in_lineage(&self, target: &VfsPath, path: &VfsPath) -> bool {
        let key = self.key(target);
        path_lineage(path).any(|item| self.key(&item) == key)
    }

    fn output_kind(&self, operation: &PluginOperation) -> Option<OutputKind> {
        (self.plugin_output_kind)(&operation.plugin_id, &operation.operation_id)
    }

    /// A directory output of a plugin operation is a write scope: it may be a root, and several
    /// operations may unpack into the same folder.
    fn is_directory_scope(&self, operation: &Operation) -> bool {
        matches!(operation, Operation::Plugin(plugin)
            if self.output_kind(plugin) == Some(OutputKind::Directory))
    }
}

/// Pure checks of a plan: roots exist and are writable where written, no directory is copied or moved
/// into itself, no two operations write the same target, no operation uses a path that an earlier
/// operation removed (all compared with the root's case sensitivity), no root is moved, renamed or
/// deleted, and `WriteFile` content is within limits. Paths in mounted roots depend on their source
/// file: removing it or an ancestor removes them, and reading from an archive that an earlier
/// operation writes is rejected. An edited file is not written by an earlier operation, because the edit
/// was made for what the plugin read. A plugin operation declares at least one output, and no output lies
/// inside one of its inputs.
///
/// On failure returns `VALIDATION_ERROR` with every issue in `details.issues`, so a preview can show
/// them all at once.
pub fn validate_plan(plan: &Plan, context: &PlanValidationContext<'_>) -> Result<(), DomainError> {
    let mut check = PlanCheck {
        context,
        operation_index: -1,
        issues: Vec::new(),
        targets: HashMap::new(),
        removed: HashSet::new(),
        written: HashSet::new(),
        edit_bytes: 0,
    };
    if plan.operations.is_empty() {
        check.invalid("The plan has no operations");
    }
    for operation in &plan.operations {
        check.operation_index += 1;
        check.operation(operation);
    }
    if check.issues.is_empty() {
        return Ok(());
    }
    Err(DomainError::validation("The plan is not valid")
        .with_details([("issues", Json::List(check.issues))]))
}

/// The checks of one plan and what its operations so far did.
struct PlanCheck<'a> {
    context: &'a PlanValidationContext<'a>,
    /// -1 before the first operation, for an issue of the whole plan.
    operation_index: i64,
    issues: Vec<Json>,
    /// Which operation writes a target.
    targets: HashMap<String, i64>,
    removed: HashSet<String>,
    written: HashSet<String>,
    /// What the edits so far carry.
    edit_bytes: usize,
}

impl PlanCheck<'_> {
    fn add(&mut self, code: DomainErrorCode, message: String) {
        let index = Json::Number(from_integer(self.operation_index));
        let issue = [
            ("operationIndex", index),
            ("code", code.as_str().into()),
            ("message", message.into()),
        ];
        self.issues.push(Json::Object(issue.into_iter().collect()));
    }

    fn invalid(&mut self, message: impl Into<String>) {
        self.add(DomainErrorCode::ValidationError, message.into());
    }

    fn cycle(&mut self, message: String) {
        self.add(DomainErrorCode::Cycle, message);
    }

    fn operation(&mut self, operation: &Operation) {
        let writes = operation.writes();
        self.roots(operation, &writes);
        match operation {
            Operation::Copy { from, to } | Operation::Move { from, to } => {
                self.transfer(operation, from, to);
            }
            Operation::Rename { path, new_name } if path.name() == Some(new_name) => {
                self.invalid("The new name equals the current name");
            }
            Operation::WriteFile { content, .. } => self.content_size(content.len()),
            Operation::EditFile(edit) => self.file_edit(edit),
            Operation::Plugin(plugin) => self.plugin_operation(plugin),
            Operation::Mkdir { .. } | Operation::Rename { .. } | Operation::Delete { .. } => {}
        }
        self.sources(operation);
        if !self.context.is_directory_scope(operation) {
            self.exclusive_targets(&operation.targets());
        }
        let context = self.context;
        self.written
            .extend(writes.iter().map(|path| context.key(path)));
        let removes = operation.removes().iter();
        self.removed.extend(removes.map(|path| context.key(path)));
    }

    fn roots(&mut self, operation: &Operation, writes: &[VfsPath]) {
        let roots = self.context.roots;
        let named: Vec<&VfsPath> = match operation {
            Operation::Copy { from, to } | Operation::Move { from, to } => vec![from, to],
            Operation::Mkdir { path }
            | Operation::Rename { path, .. }
            | Operation::Delete { path }
            | Operation::WriteFile { path, .. } => vec![path],
            Operation::EditFile(edit) => edit.sources().iter().collect(),
            Operation::Plugin(plugin) => plugin
                .inputs
                .iter()
                .chain(&plugin.declared_outputs)
                .collect(),
        };
        for path in named {
            if !roots.contains_key(path.root_key()) {
                let message = format!("Unknown root '{}'", path.root_key());
                self.add(DomainErrorCode::NotFound, message);
            }
        }
        for path in writes {
            if roots
                .get(path.root_key())
                .is_some_and(|root| !root.writable)
            {
                let message = format!("Root '{}' is read-only", path.root_key());
                self.add(DomainErrorCode::RootReadOnly, message);
            }
            if path.is_root() && !self.context.is_directory_scope(operation) {
                self.invalid("A root itself cannot be created, replaced or removed");
            }
        }
    }

    fn transfer(&mut self, operation: &Operation, from: &VfsPath, to: &VfsPath) {
        let context = self.context;
        if context.key(from) == context.key(to) {
            // Pasting into the folder the items come from: the target is the source itself.
            self.cycle(format!("'{from}' is already in this folder"));
        } else if path_contains(from, to, context.is_case_sensitive(from)) {
            let kind = operation.operation_type();
            self.cycle(format!("'{from}' cannot be {kind}d into itself"));
        } else if context.is_in_lineage(to, from) {
            // Copying a.zip out of /media/x/a.zip into /media/x would overwrite the archive being read.
            self.cycle(format!("'{to}' would overwrite the source it is read from"));
        }
    }

    fn content_size(&mut self, bytes: usize) {
        let limit = self.context.max_write_file_bytes;
        if u64::try_from(bytes).is_ok_and(|bytes| bytes > limit) {
            self.invalid(format!(
                "Content of {bytes} bytes exceeds the limit of {limit}"
            ));
        }
    }

    fn file_edit(&mut self, edit: &FileEdit) {
        for problem in problems_of(edit, self.context.max_write_file_bytes) {
            self.invalid(problem);
        }
        let before = self.edit_bytes;
        let bytes = edit.content.len().saturating_add(edit.text_bytes());
        self.edit_bytes = before.saturating_add(bytes);
        if before <= MAX_PLAN_EDIT_BYTES && self.edit_bytes > MAX_PLAN_EDIT_BYTES {
            self.invalid(format!(
                "The edits of a plan carry more than {MAX_PLAN_EDIT_BYTES} bytes"
            ));
        }
        let context = self.context;
        let path = &edit.path;
        if path.mount().is_some() {
            self.invalid(format!(
                "'{path}' lies in an opened file and cannot be edited"
            ));
        }
        if self.written.contains(&context.key(path)) {
            self.invalid(format!("'{path}' is written by an earlier operation"));
        }
        let key = context.key(path);
        let mut other_files = edit.sources().iter().skip(1);
        if other_files.any(|other| context.key(other) == key) {
            self.invalid(format!("A piece of '{path}' names the file itself"));
        }
    }

    fn plugin_operation(&mut self, operation: &PluginOperation) {
        let PluginOperation {
            plugin_id,
            operation_id,
            ..
        } = operation;
        if plugin_id.is_empty() || operation_id.is_empty() {
            self.invalid("A plugin operation names its plugin and operation");
        }
        if operation.declared_outputs.is_empty() {
            self.invalid("A plugin operation declares at least one output");
        }
        let context = self.context;
        let kind = context.output_kind(operation);
        if kind.is_none() {
            self.invalid(format!(
                "Unknown plugin operation '{plugin_id}/{operation_id}'"
            ));
        }
        let is_file = kind == Some(OutputKind::File);
        for output in &operation.declared_outputs {
            if is_file && output.is_root() {
                self.invalid("A file output cannot be a root");
            }
            for input in &operation.inputs {
                if path_contains(input, output, context.is_case_sensitive(input)) {
                    self.cycle(format!("Output '{output}' lies inside input '{input}'"));
                }
                // A file output may not replace an input or its archive. A directory output may hold an
                // input (unpack next to the archive); the runtime refuses a stream into an input's
                // lineage.
                if is_file && context.is_in_lineage(output, input) {
                    self.cycle(format!("Output '{output}' would overwrite input '{input}'"));
                }
            }
        }
    }

    fn sources(&mut self, operation: &Operation) {
        let context = self.context;
        for source in operation.sources() {
            if path_lineage(source).any(|path| self.removed.contains(&context.key(&path))) {
                self.invalid(format!("'{source}' is removed by an earlier operation"));
            }
            for archive in mount_chain(source).into_iter().map(|mount| &mount.source) {
                if path_lineage(archive).any(|path| self.written.contains(&context.key(&path))) {
                    self.invalid(format!(
                        "Archive '{archive}' is changed by an earlier operation"
                    ));
                }
            }
        }
    }

    fn exclusive_targets(&mut self, targets: &[VfsPath]) {
        for target in targets {
            let key = self.context.key(target);
            if let Some(previous) = self.targets.get(&key) {
                let message = format!("Operation {previous} already writes '{target}'");
                self.add(DomainErrorCode::Conflict, message);
            } else {
                self.targets.insert(key, self.operation_index);
            }
        }
    }
}
