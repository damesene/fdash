//! Steps and what a resumed job decides from its records.

use fdash_domain::{
    Entry, EntryKind, IntendedStep, ItemMark, RecordedOutcome, RecordedStep, StepIntent, StepRef,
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
        "stepIntent" => {
            let [source, replaced] = arguments(input);
            StepIntent::new(&entry(source), nullable(replaced, entry).as_ref()).json()
        }
        "resume" => {
            let [recorded, target, source] = arguments(input);
            let recorded = intent(recorded);
            let (target, source) = (nullable(target, entry), nullable(source, entry));
            let (target, source) = (target.as_ref(), source.as_ref());
            let renamed = target.is_some_and(|target| recorded.was_renamed(target, source));
            let unchanged = target.is_some_and(|target| recorded.source.is_unchanged(target));
            object([
                ("landed", some(&recorded.has_landed(target, source))),
                ("renamed", some(&renamed)),
                ("unchanged", some(&unchanged)),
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
        symlink: None,
        child_count: None,
        identity: mark.identity,
        born: mark.born,
    }
}

fn mark(json: &Json) -> ItemMark {
    ItemMark {
        kind: value(EntryKind::from_text, field(json, "kind")),
        size: option(json, "size").map(count),
        mtime_ms: integer(field(json, "mtimeMs")),
        identity: option(json, "identity").map(text),
        born: option(json, "born").map(text),
    }
}

fn intent(json: &Json) -> StepIntent {
    StepIntent {
        source: mark(field(json, "source")),
        lookalike: option(json, "lookalike").is_some(),
        emptied: option(json, "emptied").is_some(),
        copied: option(json, "copied").is_some(),
    }
}

pub(crate) fn recorded(json: &Json) -> RecordedStep {
    let outcome = match text(field(json, "status")).as_str() {
        "done" => RecordedOutcome::Done,
        "skipped" => RecordedOutcome::Skipped,
        _ => RecordedOutcome::Started {
            target: path(field(json, "target")),
            intent: intent(field(json, "intent")),
        },
    };
    RecordedStep {
        step_ref: StepRef::from_recorded(text(field(json, "ref"))),
        outcome,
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

impl ToJson for ItemMark {
    fn json(&self) -> Json {
        object([
            ("kind", some(&self.kind)),
            ("size", optional(self.size.as_ref())),
            ("mtimeMs", some(&self.mtime_ms)),
            ("identity", optional(self.identity.as_ref())),
            ("born", optional(self.born.as_ref())),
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
        ])
    }
}
