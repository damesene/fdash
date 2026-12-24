//! Domain values from the JSON of the vectors.

use fdash_domain::{
    ConflictPolicy, EntryName, FileContent, Operation, Plan, PlanId, PlanOrigin, PluginOperation,
    VfsPath,
};
use fdash_json::{Json, WireText, to_integer};

use crate::files::text;

/// A field that must be there.
pub(crate) fn field<'a>(json: &'a Json, key: &str) -> &'a Json {
    option(json, key).unwrap_or_else(|| panic!("no {key} in {json:?}"))
}

pub(crate) fn option<'a>(json: &'a Json, key: &str) -> Option<&'a Json> {
    json.as_object()
        .unwrap_or_else(|| panic!("not an object: {json:?}"))
        .get(key)
}

pub(crate) fn text_of(json: &Json, key: &str) -> String {
    text(field(json, key))
}

pub(crate) fn items(json: &Json) -> &[Json] {
    match json {
        Json::List(items) => items,
        _ => panic!("not a list: {json:?}"),
    }
}

/// The arguments of a call with several.
pub(crate) fn arguments<const N: usize>(json: &Json) -> &[Json; N] {
    items(json).try_into().expect("the number of arguments")
}

pub(crate) fn list<T>(json: &Json, read: impl Fn(&Json) -> T) -> Vec<T> {
    items(json).iter().map(read).collect()
}

pub(crate) fn nullable<T>(json: &Json, read: impl Fn(&Json) -> T) -> Option<T> {
    (*json != Json::Null).then(|| read(json))
}

pub(crate) fn integer(json: &Json) -> i64 {
    let number = json.as_number().and_then(to_integer);
    number.unwrap_or_else(|| panic!("not a whole number: {json:?}"))
}

pub(crate) fn count(json: &Json) -> u64 {
    integer(json).try_into().expect("not negative")
}

pub(crate) fn index(json: &Json) -> usize {
    integer(json).try_into().expect("not negative")
}

pub(crate) fn number(json: &Json) -> f64 {
    json.as_number().expect("a number")
}

pub(crate) fn flag(json: &Json) -> bool {
    *json == Json::Bool(true)
}

pub(crate) fn bytes(json: &Json) -> Vec<u8> {
    list(json, |byte| integer(byte).try_into().expect("a byte"))
}

pub(crate) fn wire_text(json: &Json) -> WireText {
    json.as_text().expect("a text").clone()
}

pub(crate) fn name(json: &Json) -> EntryName {
    EntryName::from_text(&wire_text(json)).expect("a valid name")
}

pub(crate) fn names(json: &Json) -> Vec<EntryName> {
    list(json, name)
}

pub(crate) fn path(json: &Json) -> VfsPath {
    VfsPath::parse_text(&text(json)).expect("a valid path")
}

pub(crate) fn paths(json: &Json) -> Vec<VfsPath> {
    list(json, path)
}

/// A value of a text enum: `value(ConflictPolicy::from_text, json)`.
pub(crate) fn value<T>(from_text: fn(&str) -> Option<T>, json: &Json) -> T {
    from_text(&text(json)).unwrap_or_else(|| panic!("unknown value {json:?}"))
}

pub(crate) fn operation(json: &Json) -> Operation {
    let path_of = |key| path(field(json, key));
    match text_of(json, "type").as_str() {
        "mkdir" => Operation::Mkdir {
            path: path_of("path"),
        },
        "copy" => Operation::Copy {
            from: path_of("from"),
            to: path_of("to"),
        },
        "move" => Operation::Move {
            from: path_of("from"),
            to: path_of("to"),
        },
        "rename" => Operation::Rename {
            path: path_of("path"),
            new_name: name(field(json, "newName")),
        },
        "delete" => Operation::Delete {
            path: path_of("path"),
        },
        "writeFile" => Operation::WriteFile {
            path: path_of("path"),
            content: FileContent::new(bytes(field(json, "content"))),
        },
        "pluginOperation" => Operation::Plugin(PluginOperation {
            plugin_id: text_of(json, "pluginId"),
            operation_id: text_of(json, "operationId"),
            input: field(json, "input").clone(),
            inputs: paths(field(json, "inputs")),
            declared_outputs: paths(field(json, "declaredOutputs")),
        }),
        other => panic!("unknown operation {other}"),
    }
}

pub(crate) fn plan_id(id: &str) -> PlanId {
    PlanId::parse(id).expect("a valid id")
}

pub(crate) fn policy(json: &Json) -> ConflictPolicy {
    value(ConflictPolicy::from_text, field(json, "conflictPolicy"))
}

pub(crate) fn plan(json: &Json) -> Plan {
    let origin = field(json, "origin");
    Plan {
        id: plan_id(&text_of(json, "id")),
        title: wire_text(field(json, "title")),
        origin: option(origin, "pluginId").map_or(PlanOrigin::Core, |id| PlanOrigin::Plugin {
            plugin_id: text(id),
        }),
        operations: list(field(json, "operations"), operation),
        conflict_policy: policy(json),
    }
}
