//! No counterpart: the state of a check, zod's `payload` with its path and issues.

use fdash_json::WireText;

use super::Issue;

/// How an issue affects what zod does next with the value and with those around it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Severity {
    /// A failed check: the value has the right shape, later checks run (`continue: true`).
    Check,
    /// The value has the wrong shape; of the later checks only those of a length run.
    Shape,
    /// No later check runs (`continue: false`).
    Final,
}

#[derive(Debug, Clone, Copy)]
pub(super) enum Step<'a> {
    Key(&'a WireText),
    Name(&'static str),
    Index(usize),
}

/// The issues found so far and the place that is looked at.
pub(super) struct Checker<'a> {
    path: Vec<Step<'a>>,
    pub(super) found: Vec<(Severity, Issue)>,
}

impl<'a> Checker<'a> {
    pub(super) fn new() -> Self {
        Self {
            path: Vec::new(),
            found: Vec::new(),
        }
    }

    pub(super) fn into_issues(self) -> Vec<Issue> {
        self.found.into_iter().map(|(_, issue)| issue).collect()
    }

    pub(super) fn add(&mut self, severity: Severity, message: String) {
        let steps: Vec<String> = self
            .path
            .iter()
            .map(|step| match step {
                Step::Key(key) => key.to_string_lossy().into_owned(),
                Step::Name(name) => (*name).to_owned(),
                Step::Index(index) => index.to_string(),
            })
            .collect();
        self.found.push((
            severity,
            Issue {
                path: steps.join("."),
                message,
            },
        ));
    }

    /// Runs `check` one step deeper.
    pub(super) fn at(&mut self, step: Step<'a>, check: impl FnOnce(&mut Self)) {
        self.path.push(step);
        check(self);
        self.path.pop();
    }

    /// Whether an issue from number `from` on forbids the checks that depend on the shape.
    pub(super) fn stopped(&self, from: usize) -> bool {
        self.found
            .iter()
            .skip(from)
            .any(|(severity, _)| *severity != Severity::Check)
    }

    /// Whether an issue from number `from` on forbids every later check.
    pub(super) fn ended(&self, from: usize) -> bool {
        self.found
            .iter()
            .skip(from)
            .any(|(severity, _)| *severity == Severity::Final)
    }
}
