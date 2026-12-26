//! Plan jobs through the messages of a worker.

use std::sync::Arc;

use fdash_application::ports::{BlockingVfs as _, ListOptions};
use fdash_application::testing::test_path;
use fdash_contracts::Json;
use fdash_job_runtime::worker_runtime::WorkerExit;

use super::supervisor::{Supervisor, field, text, type_of, types_of};
use super::{plan_job, result_of, start_job};

fn path(names: &[&str]) -> String {
    let segments = names.join("\",\"");
    format!(r#"{{"rootId":"media","segments":["{segments}"]}}"#)
}

fn copy(from: &[&str], to: &[&str]) -> String {
    let (from, to) = (path(from), path(to));
    format!(r#"{{"type":"copy","from":{from},"to":{to}}}"#)
}

fn start_plan(operations: &[String]) -> String {
    let operations = operations.join(",");
    start_job(&plan_job(&format!("[{operations}]"), "[]", "[]", ""))
}

fn answer(question: &str, resolution: &str) -> String {
    format!(
        r#"{{"type":"answer","questionId":"{question}","resolution":"{resolution}","applyToAll":false}}"#
    )
}

fn question_id(message: &Json) -> String {
    let id = text(message, &["question", "questionId"]);
    id.expect("a question").to_owned()
}

#[test]
fn reports_progress_the_partial_file_the_steps_and_the_result() {
    let supervisor = Supervisor::new();
    supervisor.send(&start_plan(&[copy(&["a.txt"], &["out", "a.txt"])]));
    let media = Arc::clone(&supervisor.media);
    let (messages, exit) = supervisor.end();
    let types = types_of(&messages);
    assert_eq!(types.first().map(String::as_str), Some("ready"));
    assert!(types.iter().any(|name| name == "progress"));
    let last: Vec<_> = types.iter().rev().take(2).collect();
    assert_eq!(last, ["result", "stepsDone"]);
    let mut started = messages.iter().filter(|it| type_of(it) == "stepStarted");
    let started = started.next().expect("a step");
    assert_eq!(text(started, &["ref"]), Some("0:"));
    let partial = Json::parse(&path(&["out", ".fdash-partial-j1-1"])).unwrap();
    assert_eq!(field(started, &["partial"]), Some(&partial));
    assert_eq!(result_of(&messages), ("succeeded", None));
    assert_eq!(media.read_text("/out/a.txt").as_deref(), Some("aaaa"));
    assert_eq!(exit, WorkerExit::Completed);
}

/// A stop of the server between the two loses only steps, which the job meets again (ADR-0055).
#[test]
fn tells_of_the_folders_before_the_steps() {
    let supervisor = Supervisor::new();
    supervisor.media.seed_file("/in/b.txt", "b");
    supervisor.media.seed_file("/out/in/old.txt", "old");
    let (from, to) = (path(&["in"]), path(&["out", "in"]));
    let merge = format!(r#"{{"type":"move","from":{from},"to":{to}}}"#);
    supervisor.send(&start_plan(&[merge]));
    let (messages, _) = supervisor.end();
    assert_eq!(result_of(&messages), ("succeeded", None));
    let types = types_of(&messages);
    let last: Vec<_> = types.iter().rev().take(3).collect();
    assert_eq!(last, ["result", "stepsDone", "foldersChanged"]);
}

#[test]
fn writes_the_content_of_a_file_that_arrives_on_a_binary_stream() {
    let mut supervisor = Supervisor::new();
    let mut stream = supervisor.open_stream();
    // SHA-256 of "hello".
    let digest = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
    let target = path(&["out", "movie.nfo"]);
    let write = format!(r#"[{{"type":"writeFile","path":{target},"size":5,"sha256":"{digest}"}}]"#);
    let streams = format!(r#"[{{"operationIndex":0,"stream":{}}}]"#, stream.id());
    supervisor.send(&start_job(&plan_job(&write, &streams, "[]", "")));
    assert_eq!(types_of(&supervisor.until("ready")), ["ready"]);
    stream.write_blocking("hel".into()).unwrap();
    stream.write_blocking("lo".into()).unwrap();
    stream.end_blocking().unwrap();
    let media = Arc::clone(&supervisor.media);
    let (messages, _) = supervisor.end();
    assert_eq!(result_of(&messages), ("succeeded", None));
    let written = media.read_text("/out/movie.nfo");
    assert_eq!(written.as_deref(), Some("hello"));
}

#[test]
fn asks_about_a_conflict_and_continues_with_the_answer() {
    let mut supervisor = Supervisor::new();
    supervisor.media.seed_file("/out/a.txt", "old");
    supervisor.send(&start_plan(&[copy(&["a.txt"], &["out", "a.txt"])]));
    let messages = supervisor.until("question");
    let question = messages.last().expect("a question");
    assert_eq!(text(question, &["question", "kind"]), Some("conflict"));
    let size = |name| field(question, &["question", name]).cloned();
    assert_eq!(size("sourceSize"), Some(4.into()));
    assert_eq!(size("targetSize"), Some(3.into()));
    // An answer to another question changes nothing.
    supervisor.send(&answer("unknown", "skip"));
    supervisor.send(&answer(&question_id(question), "overwrite"));
    let media = Arc::clone(&supervisor.media);
    let (messages, _) = supervisor.end();
    assert_eq!(result_of(&messages), ("succeeded", None));
    assert_eq!(media.read_text("/out/a.txt").as_deref(), Some("aaaa"));
}

#[test]
fn is_cancelled_while_it_waits_for_an_answer() {
    let mut supervisor = Supervisor::new();
    supervisor.send(&start_plan(&[copy(&["a.txt"], &["b.txt"])]));
    supervisor.until("question");
    supervisor.send(r#"{"type":"cancel","reason":"user"}"#);
    let (messages, exit) = supervisor.end();
    assert_eq!(result_of(&messages), ("cancelled", None));
    assert_eq!(exit, WorkerExit::Completed);
}

#[test]
fn reports_a_failed_step_with_its_error_and_a_summary_of_skipped_items() {
    let supervisor = Supervisor::new();
    let plan = start_plan(&[
        copy(&["a.txt"], &["b.txt"]),
        copy(&["missing.txt"], &["out", "m.txt"]),
    ]);
    supervisor.send(&plan.replace(r#""conflictPolicy":"ask""#, r#""conflictPolicy":"skip""#));
    let (messages, _) = supervisor.end();
    assert_eq!(result_of(&messages), ("failed", Some("NOT_FOUND")));
    let result = messages.last().expect("a result");
    let skipped = field(result, &["result", "itemsSkipped"]);
    assert_eq!(skipped, Some(&1.into()));
}

#[test]
fn runs_only_after_the_last_page_of_recorded_steps() {
    let mut supervisor = Supervisor::new();
    let operations = [
        copy(&["a.txt"], &["out", "a.txt"]),
        copy(&["b.txt"], &["out", "b.txt"]),
    ];
    let done = |step_ref| format!(r#"[{{"ref":"{step_ref}","status":"done"}}]"#);
    let operations = format!("[{}]", operations.join(","));
    let more = r#","moreRecordedSteps":true"#;
    supervisor.send(&start_job(&plan_job(&operations, "[]", &done("0:"), more)));
    let asked = supervisor.until("nextRecordedSteps");
    assert_eq!(types_of(&asked), ["ready", "nextRecordedSteps"]);
    let steps = done("1:");
    supervisor.send(&format!(
        r#"{{"type":"recordedSteps","steps":{steps},"more":false}}"#
    ));
    let media = Arc::clone(&supervisor.media);
    let (messages, _) = supervisor.end();
    assert_eq!(result_of(&messages), ("succeeded", None));
    assert!(!types_of(&messages).iter().any(|name| name == "stepStarted"));
    let out = media.list(&test_path("/media/out"), &ListOptions::default());
    assert_eq!(out.unwrap().entries, []);
}

/// A path in a message has at most 1,024 names.
#[test]
fn copies_and_deletes_a_tree_about_as_deep_as_a_message_can_tell() {
    let supervisor = Supervisor::new();
    let deep = "/d".repeat(1_000);
    supervisor.media.seed_file(&format!("{deep}/f.txt"), "deep");
    let delete = format!(r#"{{"type":"delete","path":{}}}"#, path(&["d"]));
    supervisor.send(&start_plan(&[copy(&["d"], &["out", "d"]), delete]));
    let media = Arc::clone(&supervisor.media);
    let (messages, exit) = supervisor.end();
    assert_eq!(result_of(&messages), ("succeeded", None));
    let copied = media.read_text(&format!("/out{deep}/f.txt"));
    assert_eq!(copied.as_deref(), Some("deep"));
    assert!(!media.exists("/d"));
    assert_eq!(exit, WorkerExit::Completed);
}
