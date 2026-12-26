//! Steps and what a resumed job decides from its records.

use fdash_domain::{
    Entry, EntryKind, IntendedStep, ItemMark, JobStep, JobStepStatus, Proof, RecordedOutcome,
    StepIntent, StepRef, Symlink, ended_outcome, is_same_item, looks_copied,
};
use fdash_json::Json;

use crate::calls::replay;
use crate::files::text;
use crate::read::{
    arguments, count, field, flag, index, integer, names, nullable, option, path, value,
};
use crate::write::{ToJson, object, optional, set, some};

#[test]
fn steps_are_treated_as_in_typescript() {
    replay("domain/steps.jsonl", answer);
}

fn answer(function: &str, input: &Json) -> Json {
    match function {
        "stepRef" => {
            let [operation, relative] = arguments(input);
            StepRef::new(index(operation), &names(relative)).json()
        }
        "parseStepRef" => {
            let parts = StepRef::from_recorded(text(input)).parts();
            let parts = parts.map(|(operation_index, relative)| {
                object([
                    ("operationIndex", some(&operation_index)),
                    ("relative", some(&relative)),
                ])
            });
            parts.unwrap_or(Json::Null)
        }
        "endedOutcome" => {
            let [ended, begun] = arguments(input);
            ended_outcome(&step(ended), nullable(begun, intent).as_ref()).json()
        }
        "likeness" => {
            let [before, now] = arguments(input);
            let (before, now) = (entry(before), entry(now));
            object([
                ("copied", some(&looks_copied(&before, &now))),
                ("same", some(&is_same_item(&before, &now))),
            ])
        }
        "stepIntent" => {
            let [source, replaced, now] = arguments(input);
            let replaced = nullable(replaced, entry);
            StepIntent::new(&entry(source), replaced.as_ref(), integer(now)).json()
        }
        "resume" => {
            let [recorded, target, source] = arguments(input);
            let recorded = intent(recorded);
            let (target, source) = (nullable(target, entry), nullable(source, entry));
            let (target, source) = (target.as_ref(), source.as_ref());
            let renamed = target.is_some_and(|target| recorded.was_renamed(target, source));
            let unchanged = target.is_some_and(|target| recorded.source.is_unchanged(target));
            let marked = target.is_some_and(|target| recorded.source.is_marked_item(target));
            let other = target.is_some_and(|target| recorded.source.may_be_other_item(target));
            let gone = target.is_some_and(|target| recorded.may_have_gone(target));
            object([
                ("landed", some(&recorded.has_landed(target, source))),
                ("renamed", some(&renamed)),
                ("unchanged", some(&unchanged)),
                ("marked", some(&marked)),
                ("other", some(&other)),
                ("gone", some(&gone)),
            ])
        }
        _ => panic!("unknown function {function}"),
    }
}

fn entry(json: &Json) -> Entry {
    let mark = mark(json);
    Entry {
        path: path(field(json, "path")),
        kind: mark.kind,
        size: mark.size,
        mtime_ms: mark.mtime_ms,
        mode: None,
        is_hidden: flag(field(json, "isHidden")),
        symlink: option(json, "symlink").map(|link| Symlink {
            target: option(link, "target").map(path),
        }),
        child_count: None,
        identity: mark.identity,
        born: mark.born,
        born_uncertain: mark.born_uncertain,
        links: None,
    }
}

fn step(json: &Json) -> JobStep {
    JobStep {
        seq: count(field(json, "seq")),
        operation_index: index(field(json, "operationIndex")),
        step_ref: StepRef::from_recorded(text(field(json, "ref"))),
        source: option(json, "source").map(path),
        target: option(json, "target").map(path),
        status: value(JobStepStatus::from_text, field(json, "status")),
        bytes: count(field(json, "bytes")),
        error_code: None,
        ending: None,
        made: None,
    }
}

fn mark(json: &Json) -> ItemMark {
    ItemMark {
        kind: value(EntryKind::from_text, field(json, "kind")),
        size: option(json, "size").map(count),
        mtime_ms: integer(field(json, "mtimeMs")),
        identity: option(json, "identity").map(text),
        born: option(json, "born").map(text),
        born_uncertain: option(json, "bornUncertain").is_some(),
    }
}

fn intent(json: &Json) -> StepIntent {
    StepIntent {
        source: mark(field(json, "source")),
        replaced: false,
        lookalike: option(json, "lookalike").is_some(),
        emptied: option(json, "emptied").is_some(),
        copied: option(json, "copied").is_some(),
        proof: Proof::weak_if(option(json, "weak").is_some()),
        edit: None,
    }
}

impl ToJson for IntendedStep {
    fn json(&self) -> Json {
        object([
            ("operationIndex", some(&self.operation_index)),
            ("ref", some(&self.step_ref)),
            ("source", some(&self.source)),
            ("target", some(&self.target)),
            ("intent", some(&self.intent)),
        ])
    }
}

impl ToJson for RecordedOutcome {
    fn json(&self) -> Json {
        let (status, target, intent) = match self {
            Self::Done { target, intent } => ("done", target.as_ref(), intent.as_ref()),
            Self::Skipped => ("skipped", None, None),
            Self::Started { target, intent } => ("started", Some(target), Some(intent)),
        };
        object([
            ("status", Some(status.into())),
            ("target", optional(target)),
            ("intent", optional(intent)),
        ])
    }
}

impl ToJson for ItemMark {
    fn json(&self) -> Json {
        object([
            ("kind", some(&self.kind)),
            ("size", optional(self.size.as_ref())),
            ("mtimeMs", some(&self.mtime_ms)),
            ("identity", optional(self.identity.as_ref())),
            ("born", optional(self.born.as_ref())),
            ("bornUncertain", set(self.born_uncertain)),
        ])
    }
}

impl ToJson for StepIntent {
    fn json(&self) -> Json {
        object([
            ("source", some(&self.source)),
            ("lookalike", set(self.lookalike)),
            ("emptied", set(self.emptied)),
            ("copied", set(self.copied)),
            ("weak", set(self.proof.is_weak())),
        ])
    }
}
