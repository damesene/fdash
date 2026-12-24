//! The commands: each answers at once with a message, a form, a plan or a waiting job.

use serde_json::{Value, json};

use crate::exports::fdash::plugin::commands::{
    Action, CommandRequest, FormRequest, Message, MessageLevel,
};
use crate::fdash::plugin::types::{
    ConflictPolicy, ErrorCode, Operation, PathSegment, Plan, PlanTemplate, PluginError,
    PluginOperationOp, TargetPath, TemplateOperation, VfsPath,
};
use crate::names::child;
use crate::sdk::errors::failure;

const ZIP: &str = ".zip";

pub(crate) fn invoke(request: CommandRequest) -> Result<Action, PluginError> {
    Ok(match request.command_id.as_str() {
        "archive-zip.unpack" => unpack_later(request),
        "archive-zip.unpack-here" => unpack(request, false),
        "archive-zip.unpack-to-folder" => unpack(request, true),
        "archive-zip.unpack-to" => unpack_to(request),
        "archive-zip.pack" => pack(request),
        other => {
            return Err(failure(
                ErrorCode::Unsupported,
                format!("Unknown command '{other}'"),
            ));
        }
    })
}

/// The name without `.zip` in any case; None for other names. A name that is not UTF-8 never ends so.
fn zip_stem(name: &PathSegment) -> Option<&str> {
    let PathSegment::Text(name) = name else {
        return None;
    };
    let (stem, ending) = name.split_at_checked(name.len().checked_sub(ZIP.len())?)?;
    (!stem.is_empty() && ending.eq_ignore_ascii_case(ZIP)).then_some(stem)
}

/// `photos.zip` becomes `photos`; other names stay as they are.
fn stem(name: &PathSegment) -> PathSegment {
    zip_stem(name).map_or_else(|| name.clone(), |stem| PathSegment::Text(stem.to_owned()))
}

fn show(level: MessageLevel, text: impl Into<String>) -> Action {
    Action::ShowMessage(Message {
        level,
        text: text.into(),
    })
}

fn no_archive() -> Action {
    show(MessageLevel::Info, "Select a .zip archive to unpack.")
}

/// The selected archives with their names.
fn archives(selection: Vec<VfsPath>) -> Vec<(VfsPath, PathSegment)> {
    let named = |path: VfsPath| {
        let name = path.segments.last().cloned()?;
        zip_stem(&name)?;
        Some((path, name))
    };
    selection.into_iter().filter_map(named).collect()
}

/// The current folder, when files can be written there.
fn writable(cwd: Option<VfsPath>) -> Option<VfsPath> {
    cwd.filter(|cwd| cwd.mounts.is_empty())
}

/// A name typed into a form, or why it cannot be one entry's name. Names are never normalised.
fn typed_name(values: &str) -> Result<String, String> {
    let values: Value = serde_json::from_str(values).unwrap_or_default();
    match values.get("name").and_then(Value::as_str) {
        None | Some("") => Err("Enter a name.".to_owned()),
        Some(name) if matches!(name, "." | "..") || name.contains(['/', '\0']) => Err(format!(
            "\"{name}\" cannot be a name: no \"/\", and not \".\" or \"..\"."
        )),
        Some(name) => Ok(name.to_owned()),
    }
}

/// A form with one field, a name; its answer comes back to `command`.
fn name_form(command: &str, title: &str, label: &str, initial: &str) -> Action {
    let schema = json!({
        "type": "object",
        "properties": { "name": { "type": "string", "title": label, "minLength": 1, "maxLength": 255 } },
        "required": ["name"],
    });
    Action::OpenForm(FormRequest {
        title: title.to_owned(),
        schema: schema.to_string(),
        initial_values: Some(json!({ "name": initial }).to_string()),
        submit_command: command.to_owned(),
        context: None,
    })
}

fn operation(id: &str, inputs: Vec<VfsPath>, output: VfsPath) -> Operation {
    Operation::PluginOperation(PluginOperationOp {
        operation_id: id.to_owned(),
        input: "null".to_owned(),
        inputs,
        declared_outputs: vec![output],
    })
}

/// A plan that unpacks each archive into the folder `into` gives for its name.
fn unpack_plan(
    archives: Vec<(VfsPath, PathSegment)>,
    into: impl Fn(&PathSegment) -> VfsPath,
) -> Action {
    Action::SubmitPlan(Plan {
        title: match archives.len() {
            1 => "Unpack the archive".to_owned(),
            count => format!("Unpack {count} archives"),
        },
        conflict_policy: ConflictPolicy::Ask,
        operations: archives
            .into_iter()
            .map(|(path, name)| operation("unpack", vec![path], into(&name)))
            .collect(),
    })
}

/// "Unpack here" and "Unpack to folder": into the current folder, or into a new folder named after each archive.
fn unpack(request: CommandRequest, own_folder: bool) -> Action {
    let archives = archives(request.selection);
    if archives.is_empty() {
        return no_archive();
    }
    let Some(cwd) = writable(request.cwd) else {
        return show(
            MessageLevel::Info,
            "Open a folder outside archives to unpack into.",
        );
    };
    unpack_plan(archives, |name| {
        if own_folder {
            child(&cwd, stem(name))
        } else {
            cwd.clone()
        }
    })
}

/// "Unpack to…": asks for the name of the folder to unpack into, below the current folder; it starts as the
/// archive's name without `.zip`. One archive unpacks into that folder, several each into a folder of its own in it.
fn unpack_to(request: CommandRequest) -> Action {
    let archives = archives(request.selection);
    let Some((_, first)) = archives.first() else {
        return no_archive();
    };
    let Some(cwd) = writable(request.cwd) else {
        return show(
            MessageLevel::Info,
            "Open a folder outside archives to unpack into.",
        );
    };
    let single = archives.len() == 1;
    let Some(values) = request.form_values else {
        let suggested = zip_stem(first).filter(|_| single).unwrap_or("unpacked");
        return name_form(
            "archive-zip.unpack-to",
            "Unpack to",
            "Folder name",
            suggested,
        );
    };
    let target = match typed_name(&values) {
        Ok(name) => child(&cwd, PathSegment::Text(name)),
        Err(problem) => return show(MessageLevel::Error, problem),
    };
    unpack_plan(archives, |name| {
        if single {
            target.clone()
        } else {
            child(&target, stem(name))
        }
    })
}

/// "Unpack" (ADR-0027): a job that waits until the user opens the folder to unpack into and presses Start; each
/// archive goes into a new folder named after it there. Items that exist are skipped.
fn unpack_later(request: CommandRequest) -> Action {
    let archives = archives(request.selection);
    let title = match archives.as_slice() {
        [] => return no_archive(),
        [(_, PathSegment::Text(name) | PathSegment::Bytes(name))] => format!("Unpack {name}"),
        several => format!("Unpack {} archives", several.len()),
    };
    Action::CreateDraft(PlanTemplate {
        title,
        conflict_policy: ConflictPolicy::Skip,
        operations: archives
            .into_iter()
            .map(|(path, name)| TemplateOperation {
                operation_id: "unpack".to_owned(),
                input: "null".to_owned(),
                inputs: vec![path],
                declared_outputs: vec![TargetPath {
                    segments: vec![stem(&name)],
                }],
            })
            .collect(),
    })
}

/// "Pack into zip": asks for the archive's name, suggesting one after the single selected item or the current folder,
/// then packs the selection into it in the current folder. A name without `.zip` gets it.
fn pack(request: CommandRequest) -> Action {
    let items = request.selection;
    if items.is_empty() {
        return show(MessageLevel::Info, "Select the files and folders to pack.");
    }
    let Some(cwd) = writable(request.cwd) else {
        return show(
            MessageLevel::Info,
            "Open a folder outside archives to pack into.",
        );
    };
    let Some(values) = request.form_values else {
        let named_after = match items.as_slice() {
            [single] => single.segments.last().or(cwd.segments.last()),
            _ => cwd.segments.last(),
        };
        let suggested = match named_after {
            Some(name @ PathSegment::Text(text)) => zip_stem(name).unwrap_or(text),
            _ => "archive",
        };
        return name_form(
            "archive-zip.pack",
            "Pack into zip",
            "Archive name",
            &format!("{suggested}{ZIP}"),
        );
    };
    let name = match typed_name(&values).map(PathSegment::Text) {
        Ok(name) if zip_stem(&name).is_some() => name,
        Ok(PathSegment::Text(name) | PathSegment::Bytes(name)) => {
            PathSegment::Text(format!("{name}{ZIP}"))
        }
        Err(problem) => return show(MessageLevel::Error, problem),
    };
    Action::SubmitPlan(Plan {
        title: "Pack into a zip archive".to_owned(),
        conflict_policy: ConflictPolicy::Ask,
        operations: vec![operation("pack", items, child(&cwd, name))],
    })
}
