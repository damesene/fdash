//! Counterpart of the plans in `packages/adapters-node/src/plugins/runtime-mapping.ts`.

use base64::Engine as _;
use base64::alphabet::URL_SAFE;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use fdash_application::plugins::PluginPlanDraft;
use fdash_contracts::plugin_runtime;
use fdash_core_api::wire::plain_text;
use fdash_domain::{ConflictPolicy, DomainError, FileContent, Operation, PluginOperation};
use fdash_json::WireText;

use super::paths::{from_runtime_path, from_runtime_paths, from_runtime_segment};

/// A plan a plugin proposed; its operations run as `plugin_id`. Paths are checked by the domain rules.
pub(crate) fn from_runtime_plan(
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

pub(crate) fn from_runtime_policy(policy: plugin_runtime::ConflictPolicy) -> ConflictPolicy {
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
    match content {
        plugin_runtime::FileContent::Text(text) => {
            FileContent::new(text.val.to_string_lossy().as_bytes())
        }
        plugin_runtime::FileContent::Base64(encoded) => {
            FileContent::new(decode_base64(&encoded.val))
        }
    }
}

/// Decodes as `Buffer.from(text, "base64")` does: both alphabets, other characters passed over, the
/// end at the first `=`, an incomplete last group dropped. So a plugin's plan means the same in both cores.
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
    use fdash_domain::VfsPath;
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
