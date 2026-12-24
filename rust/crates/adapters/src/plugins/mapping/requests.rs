//! Counterpart of the requests in `packages/adapters-node/src/plugins/runtime-mapping.ts`.

use fdash_application::plugins::PluginCommandContext;
use fdash_application::ports::PluginColumnEntry;
use fdash_contracts::plugin_runtime::{self as runtime, Caller, ColumnEntry, CommandRequest};
use fdash_domain::{EntryKind, FormValue, FormValues, UserIdentity};
use fdash_json::Json;

use super::paths::to_runtime_path;

pub fn to_runtime_caller(user: &UserIdentity) -> Caller {
    Caller {
        user_id: user.id.as_str().into(),
        display_name: user.display_name.as_str().into(),
    }
}

pub(super) fn to_runtime_kind(kind: EntryKind) -> runtime::EntryKind {
    match kind {
        EntryKind::File => runtime::EntryKind::File,
        EntryKind::Directory => runtime::EntryKind::Directory,
        EntryKind::Symlink => runtime::EntryKind::Symlink,
        EntryKind::Other => runtime::EntryKind::Other,
    }
}

pub fn from_runtime_kind(kind: runtime::EntryKind) -> EntryKind {
    match kind {
        runtime::EntryKind::File => EntryKind::File,
        runtime::EntryKind::Directory => EntryKind::Directory,
        runtime::EntryKind::Symlink => EntryKind::Symlink,
        runtime::EntryKind::Other => EntryKind::Other,
    }
}

/// An entry a plugin column is computed for.
pub fn to_runtime_column_entry(entry: &PluginColumnEntry) -> ColumnEntry {
    ColumnEntry {
        path: to_runtime_path(&entry.path),
        kind: to_runtime_kind(entry.kind),
        size: entry.size,
        mtime_ms: entry.mtime_ms,
    }
}

pub fn to_runtime_command_request(
    command_id: &str,
    context: PluginCommandContext,
) -> CommandRequest {
    CommandRequest {
        command_id: command_id.into(),
        selection: context.selection.iter().map(to_runtime_path).collect(),
        cwd: context.cwd.as_ref().map(to_runtime_path),
        layout: context.layout.into(),
        pointer: context.pointer.into(),
        form_values: context.form_values.map(form_values),
        form_context: context.form_context,
    }
}

fn form_values(values: FormValues) -> Json {
    let value = |value| match value {
        FormValue::Text(text) => Json::Text(text),
        FormValue::Number(number) => Json::Number(number),
        FormValue::Boolean(boolean) => Json::Bool(boolean),
        FormValue::List(texts) => Json::List(texts.into_iter().map(Json::Text).collect()),
    };
    let values = values.into_iter().map(|(key, given)| (key, value(given)));
    Json::Object(values.collect())
}

#[cfg(test)]
mod tests {
    use fdash_contracts::Wire as _;
    use fdash_domain::VfsPath;

    use super::*;

    #[test]
    fn a_command_gets_where_it_was_called_and_the_answers_of_its_form() {
        let context = PluginCommandContext {
            selection: vec![VfsPath::parse_text("/media/a").unwrap()],
            cwd: Some(VfsPath::parse_text("/media").unwrap()),
            layout: "dual".to_owned(),
            pointer: "fine".to_owned(),
            form_values: Some(
                [
                    ("name", FormValue::Text("x".into())),
                    ("level", FormValue::Number(9.0)),
                    ("solid", FormValue::Boolean(true)),
                    ("kinds", FormValue::List(vec!["y".into()])),
                ]
                .into_iter()
                .collect(),
            ),
            form_context: Some(Json::Null),
        };
        let request = to_runtime_command_request("zip.pack", context).to_json_text();
        let expected = concat!(
            r#"{"commandId":"zip.pack","#,
            r#""selection":[{"rootId":"media","mounts":[],"segments":[{"tag":"text","val":"a"}]}],"#,
            r#""cwd":{"rootId":"media","mounts":[],"segments":[]},"layout":"dual","pointer":"fine","#,
            r#""formValues":{"name":"x","level":9,"solid":true,"kinds":["y"]},"formContext":null}"#
        );
        assert_eq!(request, expected);
    }
}
