//! What stays recorded of a step, and what its ref names.

use fdash_domain::{
    EntryKind, EntryName, ItemMark, JobStep, JobStepStatus, Proof, RecordedOutcome, StepIntent,
    StepRef, VfsPath, ended_outcome,
};

fn path(text: &str) -> VfsPath {
    VfsPath::parse_text(text).expect("a path")
}

fn intent() -> StepIntent {
    StepIntent {
        source: ItemMark {
            kind: EntryKind::File,
            size: Some(1),
            mtime_ms: 1,
            identity: None,
            born: None,
            born_uncertain: false,
        },
        replaced: false,
        lookalike: false,
        emptied: false,
        copied: false,
        proof: Proof::Strong,
        edit: None,
    }
}

fn step(status: JobStepStatus) -> JobStep {
    JobStep {
        seq: 1,
        operation_index: 0,
        step_ref: StepRef::new(0, &[]),
        source: Some(path("/media/a")),
        target: Some(path("/media/b")),
        status,
        bytes: 1,
        error_code: None,
        ending: None,
        made: None,
    }
}

#[test]
fn a_done_step_keeps_its_intent_only_without_a_source_to_compare_with() {
    let done = step(JobStepStatus::Done);
    let target = done.target.clone();
    let compared = RecordedOutcome::Done {
        target: target.clone(),
        intent: None,
    };
    assert_eq!(ended_outcome(&done, Some(&intent())), Some(compared));
    let written = JobStep {
        source: None,
        ..done
    };
    let kept = RecordedOutcome::Done {
        target,
        intent: Some(intent()),
    };
    assert_eq!(ended_outcome(&written, Some(&intent())), Some(kept));
}

#[test]
fn a_failed_step_counts_as_begun_only_when_it_was() {
    let failed = step(JobStepStatus::Failed);
    let begun = RecordedOutcome::Started {
        target: path("/media/b"),
        intent: intent(),
    };
    assert_eq!(ended_outcome(&failed, Some(&intent())), Some(begun));
    assert_eq!(ended_outcome(&failed, None), None);
    let nowhere = JobStep {
        target: None,
        ..failed
    };
    assert_eq!(ended_outcome(&nowhere, Some(&intent())), None);
    let skipped = ended_outcome(&step(JobStepStatus::Skipped), Some(&intent()));
    assert_eq!(skipped, Some(RecordedOutcome::Skipped));
}

#[test]
fn a_ref_reads_back_what_it_names_and_nothing_reads_any_other_text() {
    let names = ["x%", "y"].map(|name| EntryName::parse(name).expect("a name"));
    let step_ref = StepRef::new(1, &names);
    assert_eq!(step_ref.parts(), Some((1, names.to_vec())));
    assert_eq!(StepRef::new(12, &[]).parts(), Some((12, Vec::new())));
    let broken = [
        "", ":", "x", "3", "x:a", "-1:a", "+1:a", " 1:a", "1:a//b", "1:a/", "1:%zz", "1:..",
    ];
    for text in broken {
        assert_eq!(
            StepRef::from_recorded(text.to_owned()).parts(),
            None,
            "{text}"
        );
    }
}

#[test]
fn only_a_ref_without_a_path_names_a_whole_operation() {
    for (text, is_whole) in [
        ("0:", true),
        ("12:", true),
        ("1:a", false),
        ("x:", false),
        ("1", false),
    ] {
        let step_ref = StepRef::from_recorded(text.to_owned());
        assert_eq!(step_ref.is_whole_operation(), is_whole, "{text}");
    }
}
