//! Names that the target root cannot store: the question and its answer.

use std::collections::HashMap;

use fdash_application::{InvalidNameQuestion, Question};
use fdash_domain::{
    ConflictResolution, DomainError, DomainErrorCode, NameRules, VfsPath, name_problem, safe_name,
};

use super::execution_state::ExecutionState;

/// What the user said about names the target root cannot store (G45). The scan phase calls
/// [`ExecutionState::target_name`] for every item a copy or move would write, so each refused name is
/// asked about (`InvalidName`: skip, or rename to a safe name) before any byte is written; the
/// execution calls it again for the same items and gets the same answers without asking twice. Only
/// answers the user gave one by one are kept (by source path), plus one answer for all; names the root
/// accepts cost a rules lookup. The files and folders a plugin writes below its output are known only when
/// it names them, so those are asked about then.
#[derive(Debug, Default)]
pub(super) struct NameAnswers {
    by_source: HashMap<VfsPath, NameAnswer>,
    for_all: Option<NameAnswer>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum NameAnswer {
    Skip,
    Rename,
}

impl ExecutionState<'_> {
    /// The target of `source` going to `to`: as it is or renamed to a name the root accepts; `None`
    /// when the user skips it.
    pub(super) fn target_name(
        &mut self,
        source: &VfsPath,
        to: &VfsPath,
    ) -> Result<Option<VfsPath>, DomainError> {
        let (Some(name), Some(parent), Some(rules)) = (to.name(), to.parent(), self.name_rules(to))
        else {
            return Ok(Some(to.clone()));
        };
        let Some(problem) = name_problem(name, &rules) else {
            return Ok(Some(to.clone()));
        };
        let suggested_name = safe_name(name, &rules);
        let renamed = parent.child(&suggested_name);
        let known = self.names.by_source.get(source).copied();
        let answer = if let Some(answer) = known.or(self.names.for_all) {
            answer
        } else {
            self.ask_about_name(InvalidNameQuestion {
                source: source.clone(),
                target: to.clone(),
                problem,
                suggested_name,
            })?
        };
        Ok((answer == NameAnswer::Rename).then_some(renamed))
    }

    fn ask_about_name(&mut self, question: InvalidNameQuestion) -> Result<NameAnswer, DomainError> {
        let source = question.source.clone();
        let answer = self.ask(Question::InvalidName(question))?;
        let what = match answer.resolution {
            ConflictResolution::Rename => NameAnswer::Rename,
            ConflictResolution::Skip | ConflictResolution::Overwrite => NameAnswer::Skip,
        };
        if answer.apply_to_all {
            self.names.for_all = Some(what);
        } else {
            self.names.by_source.insert(source, what);
        }
        Ok(what)
    }

    /// Fails with `INVALID_NAME` when the root cannot store the name of `path`: for names a plan
    /// gives itself (a new folder, a rename, a written file, a plugin operation's declared output), which have
    /// no item to skip.
    pub(super) fn check_name(&self, path: &VfsPath) -> Result<(), DomainError> {
        let (Some(name), Some(rules)) = (path.name(), self.name_rules(path)) else {
            return Ok(());
        };
        let Some(problem) = name_problem(name, &rules) else {
            return Ok(());
        };
        let message = "The target cannot store this name";
        Err(
            DomainError::new(DomainErrorCode::InvalidName, message).with_details([
                ("path", path.to_string().into()),
                ("problem", problem.as_str().into()),
                ("suggestedName", safe_name(name, &rules).to_string().into()),
            ]),
        )
    }

    fn name_rules(&self, path: &VfsPath) -> Option<NameRules> {
        self.provider(path).ok()?.capabilities().name_rules
    }
}
