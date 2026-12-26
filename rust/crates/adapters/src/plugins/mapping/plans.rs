//! Plans that plugins propose, in core terms.

use base64::Engine as _;
use base64::alphabet::URL_SAFE;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use fdash_application::plugins::PluginPlanDraft;
use fdash_contracts::plugin_runtime;
use fdash_core_api::wire::{count_to_dto, file_part, plain_text};
use fdash_domain::{
    ConflictPolicy, DomainError, EditChange, EditPiece, ExpectedFile, FileContent, FileEdit,
    Operation, PluginOperation,
};
use fdash_json::WireText;

use super::paths::{from_runtime_path, from_runtime_paths, from_runtime_segment};

/// A plan a plugin proposed; its operations run as `plugin_id`. Paths are checked by the domain rules.
pub fn from_runtime_plan(
    plan: plugin_runtime::Plan,
    plugin_id: &str,
) -> Result<PluginPlanDraft, DomainError> {
    let operations = plan.operations.into_iter();
    let operations = operations.map(|operation| from_runtime_operation(operation, plugin_id));
    Ok(PluginPlanDraft {
        title: plan.title,
        operations: operations.collect::<Result<_, _>>()?,
        conflict_policy: from_runtime_policy(plan.conflict_policy),
    })
}

pub(super) fn from_runtime_policy(policy: plugin_runtime::ConflictPolicy) -> ConflictPolicy {
    match policy {
        plugin_runtime::ConflictPolicy::Ask => ConflictPolicy::Ask,
        plugin_runtime::ConflictPolicy::Overwrite => ConflictPolicy::Overwrite,
        plugin_runtime::ConflictPolicy::Skip => ConflictPolicy::Skip,
        plugin_runtime::ConflictPolicy::Rename => ConflictPolicy::Rename,
        plugin_runtime::ConflictPolicy::OverwriteIfNewer => ConflictPolicy::OverwriteIfNewer,
    }
}

fn from_runtime_operation(
    operation: plugin_runtime::Operation,
    plugin_id: &str,
) -> Result<Operation, DomainError> {
    use plugin_runtime::Operation as Runtime;
    Ok(match operation {
        Runtime::Mkdir(mkdir) => Operation::Mkdir {
            path: from_runtime_path(mkdir.val.path)?,
        },
        Runtime::Delete(delete) => Operation::Delete {
            path: from_runtime_path(delete.val.path)?,
        },
        Runtime::Copy(copy) => Operation::Copy {
            from: from_runtime_path(copy.val.from)?,
            to: from_runtime_path(copy.val.to)?,
        },
        Runtime::Move(moved) => Operation::Move {
            from: from_runtime_path(moved.val.from)?,
            to: from_runtime_path(moved.val.to)?,
        },
        Runtime::Rename(rename) => Operation::Rename {
            path: from_runtime_path(rename.val.path)?,
            new_name: from_runtime_segment(rename.val.new_name)?,
        },
        Runtime::WriteFile(write) => Operation::WriteFile {
            path: from_runtime_path(write.val.path)?,
            content: file_content(&write.val.content),
        },
        Runtime::EditFile(edit) => Operation::EditFile(Box::new(from_runtime_edit(edit.val)?)),
        Runtime::PluginOperation(run) => Operation::Plugin(PluginOperation {
            plugin_id: plugin_id.to_owned(),
            operation_id: plain_text(&run.val.operation_id)?,
            input: run.val.input,
            inputs: from_runtime_paths(run.val.inputs)?,
            declared_outputs: from_runtime_paths(run.val.declared_outputs)?,
        }),
    })
}

fn file_content(content: &plugin_runtime::FileContent) -> FileContent {
    FileContent::new(content_bytes(content))
}

fn content_bytes(content: &plugin_runtime::FileContent) -> Vec<u8> {
    match content {
        plugin_runtime::FileContent::Text(text) => text.val.to_string_lossy().as_bytes().to_vec(),
        plugin_runtime::FileContent::Base64(encoded) => decode_base64(&encoded.val),
    }
}

fn from_runtime_edit(edit: plugin_runtime::EditFileOp) -> Result<FileEdit, DomainError> {
    use plugin_runtime::EditPiece as Runtime;
    let part = |part: plugin_runtime::FilePart| {
        let sha256 = plain_text(&part.sha256)?;
        file_part(part.offset, part.length, &sha256)
    };
    let mut content = Vec::new();
    let pieces = edit.pieces.into_iter().map(|piece| {
        Ok(match piece {
            Runtime::Old(old) => EditPiece::Old {
                offset: old.val.offset,
                length: old.val.length,
            },
            Runtime::New(new) => {
                let bytes = content_bytes(&new.val);
                let length = count_to_dto(bytes.len());
                content.extend(bytes);
                EditPiece::New { length }
            }
            Runtime::Zeros(zeros) => EditPiece::Zeros {
                length: zeros.val.length,
            },
            Runtime::File(file) => EditPiece::File {
                path: from_runtime_path(file.val.path)?,
                part: part(file.val.part)?,
            },
        })
    });
    let pieces = pieces.collect::<Result<_, DomainError>>()?;
    let changes = edit.changes.into_iter().map(|change| EditChange {
        label: change.label.to_string_lossy().into(),
        before: change.before.map(|text| text.to_string_lossy().into()),
        after: change.after.map(|text| text.to_string_lossy().into()),
    });
    Ok(FileEdit::new(
        from_runtime_path(edit.path)?,
        ExpectedFile {
            size: edit.expected.size,
            mtime_ms: edit.expected.mtime_ms,
            parts: edit
                .expected
                .parts
                .into_iter()
                .map(part)
                .collect::<Result<_, _>>()?,
        },
        pieces,
        FileContent::new(content),
        changes.collect(),
        edit.keep_time,
    ))
}

/// Decodes as `Buffer.from(text, "base64")` does: both alphabets, other characters passed over, the
/// end at the first `=`, an incomplete last group dropped.
fn decode_base64(text: &WireText) -> Vec<u8> {
    const LENIENT: GeneralPurpose = GeneralPurpose::new(
        &URL_SAFE,
        GeneralPurposeConfig::new()
            .with_decode_allow_trailing_bits(true)
            .with_decode_padding_mode(DecodePaddingMode::RequireNone),
    );
    let mut units: Vec<u8> = text
        .to_string_lossy()
        .bytes()
        .take_while(|byte| *byte != b'=')
        .filter_map(|byte| match byte {
            b'+' => Some(b'-'),
            b'/' => Some(b'_'),
            b'-' | b'_' => Some(byte),
            _ => byte.is_ascii_alphanumeric().then_some(byte),
        })
        .collect();
    if units.len() % 4 == 1 {
        units.pop();
    }
    // Only characters of the alphabet are left, in complete groups.
    LENIENT.decode(units).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use fdash_contracts::Contract as _;
    use fdash_domain::{FilePart, VfsPath};
    use fdash_json::Json;

    use super::*;

    #[test]
    fn a_proposed_plan_has_operations_of_the_proposing_plugin() {
        let path = |name: &str| {
            format!(
                r#"{{"rootId":"media","mounts":[],"segments":[{{"tag":"text","val":"{name}"}}]}}"#
            )
        };
        let plan = format!(
            r#"{{"title":"Organize","conflictPolicy":"rename","operations":[
                {{"tag":"mkdir","val":{{"path":{}}}}},
                {{"tag":"writeFile","val":{{"path":{},"content":{{"tag":"text","val":"hi"}}}}}},
                {{"tag":"pluginOperation","val":{{"operationId":"pack","input":{{"level":9}},"inputs":[],"declaredOutputs":[]}}}}
            ]}}"#,
            path("new"),
            path("a.nfo"),
        );
        let plan = plugin_runtime::Plan::parse(Json::parse(&plan).unwrap()).unwrap();
        let draft = from_runtime_plan(plan, "organizer").unwrap();
        assert_eq!(draft.title, "Organize");
        assert_eq!(draft.conflict_policy, ConflictPolicy::Rename);
        let expected = [
            Operation::Mkdir {
                path: VfsPath::parse_text("/media/new").unwrap(),
            },
            Operation::WriteFile {
                path: VfsPath::parse_text("/media/a.nfo").unwrap(),
                content: FileContent::new(*b"hi"),
            },
            Operation::Plugin(PluginOperation {
                plugin_id: "organizer".to_owned(),
                operation_id: "pack".to_owned(),
                input: Json::parse(r#"{"level":9}"#).unwrap(),
                inputs: Vec::new(),
                declared_outputs: Vec::new(),
            }),
        ];
        assert_eq!(draft.operations, expected);
    }

    #[test]
    fn a_proposed_edit_is_the_whole_new_file() {
        let path = |name: &str| {
            format!(
                r#"{{"rootId":"media","mounts":[],"segments":[{{"tag":"text","val":"{name}"}}]}}"#
            )
        };
        let sha256 = "0f".repeat(32);
        let edit = |sha256: &str| {
            let text = format!(
                r#"{{"title":"Tags","conflictPolicy":"ask","operations":[{{"tag":"editFile","val":{{
                    "path":{},"keepTime":true,
                    "expected":{{"size":100,"mtimeMs":5,"parts":[{{"offset":0,"length":10,"sha256":"{sha256}"}}]}},
                    "pieces":[
                        {{"tag":"new","val":{{"tag":"text","val":"é"}}}},
                        {{"tag":"zeros","val":{{"length":4}}}},
                        {{"tag":"file","val":{{"path":{},"part":{{"offset":1,"length":2,"sha256":"{sha256}"}}}}}},
                        {{"tag":"old","val":{{"offset":10,"length":90}}}},
                        {{"tag":"new","val":{{"tag":"base64","val":"aGk="}}}}
                    ],
                    "changes":[{{"label":"Title","before":"a"}}]
                }}}}]}}"#,
                path("a.mp3"),
                path("a.jpg"),
            );
            let plan = plugin_runtime::Plan::parse(Json::parse(&text).unwrap()).unwrap();
            from_runtime_plan(plan, "tags")
        };
        let part = |offset, length| FilePart {
            offset,
            length,
            sha256: [0x0f; 32],
        };
        let expected = ExpectedFile {
            size: 100,
            mtime_ms: 5,
            parts: vec![part(0, 10)],
        };
        let pieces = vec![
            EditPiece::New { length: 2 },
            EditPiece::Zeros { length: 4 },
            EditPiece::File {
                path: VfsPath::parse_text("/media/a.jpg").unwrap(),
                part: part(1, 2),
            },
            EditPiece::Old {
                offset: 10,
                length: 90,
            },
            EditPiece::New { length: 2 },
        ];
        let changes = vec![EditChange {
            label: "Title".to_owned(),
            before: Some("a".to_owned()),
            after: None,
        }];
        let at = VfsPath::parse_text("/media/a.mp3").unwrap();
        let content = FileContent::new("éhi".as_bytes());
        let wanted = FileEdit::new(at, expected, pieces, content, changes, true);
        let draft = edit(&sha256).unwrap();
        assert_eq!(draft.operations, [Operation::EditFile(Box::new(wanted))]);
        assert!(edit("0f").is_err());
        assert!(edit(&"xy".repeat(32)).is_err());
    }

    #[test]
    fn base64_is_read_as_node_reads_it() {
        // Answers of `Buffer.from(text, "base64")` in Node 26.
        let cases: [(&str, &[u8]); 7] = [
            ("aGk=", b"hi"),
            ("aGk", b"hi"),
            ("a Gk\n=", b"hi"),
            ("-_-_", &[0xfb, 0xff, 0xbf]),
            ("+/+/", &[0xfb, 0xff, 0xbf]),
            ("aGkx!A", b"hi1"),
            ("", b""),
        ];
        for (text, expected) in cases {
            assert_eq!(decode_base64(&text.into()), expected, "{text}");
        }
    }
}
