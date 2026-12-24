//! Uploads and downloads.

use fdash_domain::{
    DownloadInterruption, DownloadRun, UploadConflictPolicy, UploadFileSpec, UploadInterruption,
    UploadRun, create_download_job, create_upload_job, download_file_name, download_interrupted,
    download_label, download_plan, upload_folders, upload_interrupted, upload_label,
};
use fdash_json::Json;

use crate::calls::replay;
use crate::files::text;
use crate::read::{
    arguments, count, field, list, name, names, path, paths, plan_id, text_of, value,
};
use crate::read_job::new_job;
use crate::write::{ToJson, object, some};

#[test]
fn transfers_are_treated_as_in_typescript() {
    replay("domain/transfers.jsonl", answer);
}

fn answer(function: &str, input: &Json) -> Json {
    match function {
        "uploadJob" => {
            let run = upload_run(input);
            object([
                ("folders", some(&upload_folders(&run))),
                ("label", some(&upload_label(&run))),
                ("job", some(&create_upload_job(new_job(), &run))),
            ])
        }
        "uploadInterrupted" => {
            upload_interrupted(value(UploadInterruption::from_text, input)).json()
        }
        "downloadJob" => {
            let run = download_run(input);
            object([
                ("job", some(&create_download_job(new_job(), &run))),
                ("plan", some(&download_plan(plan_id("plan-5"), &run))),
            ])
        }
        "downloadLabel" => download_label(&download_run(input)).json(),
        "downloadFileName" => {
            let [sources, extension] = arguments(input);
            download_file_name(&paths(sources), &text(extension)).json()
        }
        "downloadInterrupted" => {
            download_interrupted(value(DownloadInterruption::from_text, input)).json()
        }
        _ => panic!("unknown function {function}"),
    }
}

fn upload_run(json: &Json) -> UploadRun {
    UploadRun {
        target: path(field(json, "target")),
        files: list(field(json, "files"), |file| UploadFileSpec {
            path: names(field(file, "path")),
            size: count(field(file, "size")),
        }),
        folders: list(field(json, "folders"), names),
        conflict_policy: value(
            UploadConflictPolicy::from_text,
            field(json, "conflictPolicy"),
        ),
    }
}

fn download_run(json: &Json) -> DownloadRun {
    DownloadRun {
        plugin_id: text_of(json, "pluginId"),
        operation_id: text_of(json, "operationId"),
        sources: paths(field(json, "sources")),
        file_name: name(field(json, "fileName")),
        mime: text_of(json, "mime"),
    }
}
