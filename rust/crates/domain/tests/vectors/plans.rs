//! Operations, plans, their builders and the validator.

use std::collections::HashMap;

use fdash_domain::{
    OutputKind, PlanId, PlanValidationContext, RootCapabilities, RootKey, TransferKind,
    TransferPlanInput, VfsPath, build_create_folder_plan, build_create_folders_plan,
    build_delete_plan, build_rename_plan, build_transfer_plan, path_lineage, validate_plan,
};
use fdash_json::Json;

use crate::calls::replay;
use crate::files::text;
use crate::read::{
    arguments, count, field, flag, index, items, list, name, names, operation, path, paths, plan,
    plan_id, policy, text_of,
};
use crate::write::{ToJson, object, some};

#[test]
fn plans_are_treated_as_in_typescript() {
    replay("domain/plans.jsonl", answer);
}

fn id() -> PlanId {
    plan_id("plan-1")
}

fn answer(function: &str, input: &Json) -> Json {
    match function {
        "operationPaths" => {
            let operation = operation(input);
            object([
                ("targets", some(&*operation.targets())),
                ("writes", some(&*operation.writes())),
                ("sources", some(operation.sources())),
                ("removesSource", some(&operation.removes_source())),
            ])
        }
        "excludeOperations" => {
            let [whole, excluded] = arguments(input);
            plan(whole)
                .without(&items(excluded).iter().map(index).collect())
                .json()
        }
        "validatePlan" => validate(input),
        "buildTransferPlan" => {
            let kind = match text_of(input, "kind").as_str() {
                "copy" => TransferKind::Copy,
                _ => TransferKind::Move,
            };
            build_transfer_plan(TransferPlanInput {
                id: id(),
                kind,
                sources: &paths(field(input, "sources")),
                target_dir: &path(field(input, "targetDir")),
                conflict_policy: policy(input),
            })
            .json()
        }
        "buildCreateFolderPlan" => {
            let name = name(field(input, "name"));
            build_create_folder_plan(id(), &path(field(input, "parent")), &name).json()
        }
        "buildCreateFoldersPlan" => {
            let folders = list(field(input, "folders"), names);
            build_create_folders_plan(id(), &path(field(input, "parent")), &folders).json()
        }
        "buildRenamePlan" => {
            let new_name = name(field(input, "newName"));
            build_rename_plan(id(), &path(field(input, "path")), new_name).json()
        }
        "buildDeletePlan" => build_delete_plan(id(), &paths(field(input, "paths"))).json(),
        _ => panic!("unknown function {function}"),
    }
}

fn validate(input: &Json) -> Json {
    let [checked, roots, limit] = arguments(input);
    let checked = plan(checked);
    let known: HashMap<String, RootCapabilities> = items(roots).iter().map(root).collect();
    let plugin_output_kind = |plugin: &str, operation: &str| match (plugin, operation) {
        ("acme", "pack") => Some(OutputKind::File),
        ("acme", "unpack") => Some(OutputKind::Directory),
        _ => None,
    };
    // A key is never made from a text, so the roots come from the plan's own paths.
    let named = checked.operations.iter().flat_map(|operation| {
        let writes = operation.writes().into_owned();
        [writes, operation.sources().to_vec()].concat()
    });
    let roots: HashMap<RootKey, RootCapabilities> = named
        .flat_map(|path: VfsPath| path_lineage(&path).collect::<Vec<_>>())
        .filter_map(|path| {
            let capabilities = known.get(path.root_key().as_str())?;
            Some((path.root_key().clone(), capabilities.clone()))
        })
        .collect();
    let context = PlanValidationContext {
        roots: &roots,
        plugin_output_kind: &plugin_output_kind,
        max_write_file_bytes: count(limit),
    };
    validate_plan(&checked, &context).err().json()
}

fn root(entry: &Json) -> (String, RootCapabilities) {
    let [key, capabilities] = arguments(entry);
    let has = |key| flag(field(capabilities, key));
    let capabilities = RootCapabilities {
        writable: has("writable"),
        case_sensitive: has("caseSensitive"),
        supports_symlinks: has("supportsSymlinks"),
        supports_posix_permissions: has("supportsPosixPermissions"),
        name_rules: None,
    };
    (text(key), capabilities)
}
