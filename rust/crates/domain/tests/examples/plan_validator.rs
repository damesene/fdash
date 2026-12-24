//! Counterpart of `plan-validator.test.ts`; its part about mounts and plugin operations is in
//! `validate_mounts.rs`.

use std::collections::HashMap;

use fdash_domain::{
    ConflictPolicy, DomainErrorCode, FileContent, Operation, OutputKind, Plan, PlanOrigin,
    PlanValidationContext, RootCapabilities, validate_plan,
};
use fdash_json::{Json, JsonObject};

use crate::support::{copy, delete, mkdir, move_to, path, plan_id, rename};

const CONFLICT: &str = "CONFLICT";
const CYCLE: &str = "CYCLE";
const ROOT_READ_ONLY: &str = "ROOT_READ_ONLY";
const VALIDATION_ERROR: &str = "VALIDATION_ERROR";
const NOTHING: [&str; 0] = [];

/// `/mac` ignores case, `/backup` and the opened archive are read-only.
fn roots() -> HashMap<fdash_domain::RootKey, RootCapabilities> {
    let root = |at: &str, writable, case_sensitive| {
        let capabilities = RootCapabilities {
            writable,
            case_sensitive,
            supports_symlinks: true,
            supports_posix_permissions: true,
            name_rules: None,
        };
        (path(at).root_key().clone(), capabilities)
    };
    HashMap::from([
        root("/media", true, true),
        root("/backup", false, true),
        root("/mac", true, false),
        root("/media/a.zip//acme-zip.zip:/", false, true),
    ])
}

fn output_kind(plugin_id: &str, operation_id: &str) -> Option<OutputKind> {
    match (plugin_id, operation_id) {
        ("acme-zip", "pack") => Some(OutputKind::File),
        ("acme-zip", "unpack") => Some(OutputKind::Directory),
        _ => None,
    }
}

#[derive(Debug)]
pub(crate) struct Issue {
    operation: String,
    pub(crate) code: String,
    message: String,
}

pub(crate) fn issues(operations: Vec<Operation>) -> Vec<Issue> {
    let plan = Plan {
        id: plan_id("p"),
        title: "t".into(),
        origin: PlanOrigin::Core,
        operations,
        conflict_policy: ConflictPolicy::Ask,
    };
    let context = PlanValidationContext {
        roots: &roots(),
        plugin_output_kind: &output_kind,
        max_write_file_bytes: 4,
    };
    let Err(error) = validate_plan(&plan, &context) else {
        return Vec::new();
    };
    assert_eq!(error.code, DomainErrorCode::ValidationError);
    let details = error.details.expect("the issues");
    let Some(Json::List(issues)) = details.get("issues") else {
        return Vec::new();
    };
    let objects = issues.iter().filter_map(Json::as_object);
    objects.map(issue).collect()
}

fn issue(issue: &JsonObject) -> Issue {
    let text = |key| {
        let text = issue.get(key).and_then(Json::as_text);
        text.map(|text| text.to_string_lossy().into_owned())
            .expect("a text")
    };
    Issue {
        operation: issue
            .get("operationIndex")
            .map_or_else(String::new, Json::to_text),
        code: text("code"),
        message: text("message"),
    }
}

pub(crate) fn codes(operations: Vec<Operation>) -> Vec<String> {
    issues(operations)
        .into_iter()
        .map(|issue| issue.code)
        .collect()
}

fn write_file(at: &str, length: usize) -> Operation {
    Operation::WriteFile {
        path: path(at),
        content: FileContent::new(vec![0; length]),
    }
}

/// The operation and the code of every issue.
fn found(issues: &[Issue]) -> Vec<(&str, &str)> {
    issues
        .iter()
        .map(|issue| (issue.operation.as_str(), issue.code.as_str()))
        .collect()
}

#[test]
fn accepts_a_well_formed_plan() {
    let operations = vec![
        mkdir("/media/new"),
        copy("/backup/a", "/media/new/a"),
        write_file("/media/new/a.nfo", 4),
    ];
    assert_eq!(codes(operations), NOTHING);
}

#[test]
fn rejects_an_empty_plan() {
    assert_eq!(codes(Vec::new()), [VALIDATION_ERROR]);
}

#[test]
fn rejects_copying_or_moving_a_directory_into_itself() {
    assert_eq!(codes(vec![copy("/media/a", "/media/a/b/a")]), [CYCLE]);
    assert_eq!(codes(vec![move_to("/media/a", "/media/a")]), [CYCLE]);
}

#[test]
fn says_so_when_the_items_are_pasted_into_the_folder_they_are_in() {
    let text = "/media/docs/a.txt";
    for (operation, message) in [
        (
            copy(text, text),
            "'/media/docs/a.txt' is already in this folder",
        ),
        (
            move_to(text, text),
            "'/media/docs/a.txt' is already in this folder",
        ),
        (
            copy("/mac/Docs/A.txt", "/mac/docs/a.txt"),
            "'/mac/Docs/A.txt' is already in this folder",
        ),
        (
            move_to("/media/a", "/media/a/b/a"),
            "'/media/a' cannot be moved into itself",
        ),
    ] {
        let issues = issues(vec![operation]);
        assert_eq!(found(&issues), [("0", CYCLE)]);
        assert_eq!(issues[0].message, message);
    }
}

#[test]
fn allows_siblings_with_a_common_prefix() {
    assert_eq!(codes(vec![copy("/media/a", "/media/ab")]), NOTHING);
}

#[test]
fn rejects_writes_to_read_only_roots_including_the_source_of_a_move() {
    for operation in [
        copy("/media/a", "/backup/a"),
        move_to("/backup/a", "/media/a"),
        delete("/backup/a"),
    ] {
        assert_eq!(
            codes(vec![operation.clone()]),
            [ROOT_READ_ONLY],
            "{operation:?}"
        );
    }
}

#[test]
fn rejects_unknown_roots() {
    assert_eq!(codes(vec![mkdir("/nope/a")]), ["NOT_FOUND"]);
}

#[test]
fn rejects_two_operations_writing_the_same_target() {
    let issues = issues(vec![
        copy("/media/x/a", "/media/t/a"),
        copy("/media/y/a", "/media/t/a"),
    ]);
    assert_eq!(found(&issues), [("1", CONFLICT)]);
    assert!(issues[0].message.contains("Operation 0"));
}

#[test]
fn treats_a_rename_target_as_a_write_target() {
    let operations = vec![rename("/media/a", "b"), mkdir("/media/b")];
    assert_eq!(codes(operations), [CONFLICT]);
}

#[test]
fn rejects_using_a_path_removed_by_an_earlier_operation_including_descendants() {
    let deleted = vec![delete("/media/a"), copy("/media/a/b", "/media/c")];
    assert_eq!(codes(deleted), [VALIDATION_ERROR]);
    let moved = vec![move_to("/media/a", "/media/z"), delete("/media/a")];
    assert_eq!(codes(moved), [VALIDATION_ERROR]);
}

#[test]
fn refuses_to_create_replace_or_remove_a_root_itself() {
    assert_eq!(codes(vec![delete("/media")]), [VALIDATION_ERROR]);
    assert_eq!(codes(vec![copy("/backup/x", "/media")]), [VALIDATION_ERROR]);
}

#[test]
fn enforces_the_write_file_size_limit() {
    assert_eq!(codes(vec![write_file("/media/a", 5)]), [VALIDATION_ERROR]);
}

#[test]
fn reports_every_issue_with_its_operation_index() {
    let issues = issues(vec![mkdir("/backup/a"), copy("/media/a", "/media/a/x")]);
    assert_eq!(found(&issues), [("0", ROOT_READ_ONLY), ("1", CYCLE)]);
}

#[test]
fn reports_two_targets_that_differ_only_in_case_as_a_conflict_on_a_case_insensitive_root() {
    let insensitive = vec![mkdir("/mac/A.txt"), mkdir("/mac/a.txt")];
    assert_eq!(codes(insensitive), [CONFLICT]);
    let sensitive = vec![mkdir("/media/A.txt"), mkdir("/media/a.txt")];
    assert_eq!(codes(sensitive), NOTHING);
}

#[test]
fn detects_copying_a_folder_into_itself_spelled_in_another_case_on_a_case_insensitive_root() {
    assert_eq!(
        codes(vec![copy("/mac/Photos", "/mac/photos/inner")]),
        [CYCLE]
    );
    assert_eq!(
        codes(vec![copy("/media/Photos", "/media/photos/inner")]),
        NOTHING
    );
}

#[test]
fn treats_a_path_removed_in_another_case_as_removed_on_a_case_insensitive_root() {
    let operations = vec![delete("/mac/Old"), rename("/mac/old/file", "new")];
    assert_eq!(codes(operations), [VALIDATION_ERROR]);
}

#[test]
fn still_allows_a_rename_that_only_changes_case_on_a_case_insensitive_root() {
    assert_eq!(codes(vec![rename("/mac/readme", "README")]), NOTHING);
}
