//! Counterpart of the part "with mounts and plugin operations" of `plan-validator.test.ts`.

use fdash_domain::{Operation, PluginOperation};
use fdash_json::Json;

use crate::plan_validator::codes;
use crate::support::{copy, delete, paths};

fn plugin(operation_id: &str, inputs: &[&str], outputs: &[&str]) -> Operation {
    Operation::Plugin(PluginOperation {
        plugin_id: "acme-zip".to_owned(),
        operation_id: operation_id.to_owned(),
        input: Json::Object([("level", Json::from(6))].into_iter().collect()),
        inputs: paths(inputs),
        declared_outputs: paths(outputs),
    })
}

fn pack(input: &str, outputs: &[&str]) -> Operation {
    plugin("pack", &[input], outputs)
}

fn unpack(input: &str, output: &str) -> Operation {
    plugin("unpack", &[input], &[output])
}

#[track_caller]
fn refused(operations: Vec<Operation>, code: &str) {
    let codes = codes(operations);
    assert!(codes.iter().any(|found| found == code), "{codes:?}");
}

#[track_caller]
fn accepted(operations: Vec<Operation>) {
    let codes = codes(operations);
    assert!(codes.is_empty(), "{codes:?}");
}

#[test]
fn copies_out_of_a_mounted_archive_like_from_any_root() {
    accepted(vec![copy("/media/a.zip//acme-zip.zip:/dir", "/media/out")]);
}

#[test]
fn never_writes_into_a_mounted_root() {
    let inside = "/media/a.zip//acme-zip.zip:/x";
    refused(vec![copy("/media/x", inside)], "ROOT_READ_ONLY");
    refused(vec![delete(inside)], "ROOT_READ_ONLY");
}

#[test]
fn rejects_reading_from_an_archive_removed_or_replaced_earlier_in_the_plan() {
    let from_zip = copy("/media/a.zip//acme-zip.zip:/x", "/media/out");
    let removed = delete("/media/a.zip");
    let replaced = copy("/media/b.zip", "/media/a.zip");
    refused(vec![removed.clone(), from_zip.clone()], "VALIDATION_ERROR");
    refused(vec![replaced, from_zip.clone()], "VALIDATION_ERROR");
    accepted(vec![from_zip, removed]);
}

#[test]
fn validates_plugin_outputs_as_targets() {
    let dir = "/media/dir";
    let packed = pack(dir, &["/media/dir.zip"]);
    accepted(vec![packed.clone()]);
    refused(vec![pack(dir, &["/backup/dir.zip"])], "ROOT_READ_ONLY");
    refused(vec![pack(dir, &[])], "VALIDATION_ERROR");
    refused(vec![pack(dir, &["/media/dir/self.zip"])], "CYCLE");
    let written = copy("/media/x", "/media/dir.zip");
    refused(vec![written, packed], "CONFLICT");
}

#[test]
fn allows_unpacking_into_a_root_or_the_folder_holding_the_archive_also_twice_into_one_folder() {
    accepted(vec![unpack("/media/d/a.zip", "/media")]);
    accepted(vec![unpack("/media/d/a.zip", "/media/d")]);
    accepted(vec![
        unpack("/media/a.zip", "/media/out"),
        unpack("/media/b.zip", "/media/out"),
    ]);
}

#[test]
fn never_lets_a_file_output_replace_an_input_or_the_archive_it_is_read_from() {
    let from_archive = pack("/media/d/a.zip//acme-zip.zip:/x", &["/media/d/a.zip"]);
    refused(vec![from_archive], "CYCLE");
    refused(vec![pack("/media/a", &["/media"])], "VALIDATION_ERROR");
    let unknown = plugin("nope", &["/media/a"], &["/media/b"]);
    refused(vec![unknown], "VALIDATION_ERROR");
}

#[test]
fn rejects_copying_an_item_out_of_an_archive_onto_that_archive() {
    let onto_itself = copy("/media/x/a.zip//acme-zip.zip:/a.zip", "/media/x/a.zip");
    refused(vec![onto_itself], "CYCLE");
}

#[test]
fn rejects_plugin_inputs_removed_earlier() {
    let operations = vec![
        delete("/media/dir"),
        pack("/media/dir/f", &["/media/f.zip"]),
    ];
    refused(operations, "VALIDATION_ERROR");
}
