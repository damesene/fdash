//! The functions around the messages.

use std::ffi::OsStr;

use fdash_contracts::{
    CategorySource, Json, LINK_ABORT, LINK_CLOSE, LINK_CREDIT, LINK_DATA, LINK_END, LINK_MESSAGE,
    LinkFrameDecoder, LinkFrameEncoder, LinkFrameEvent, LinkFrameKind, USER_DATA_DEFINITIONS,
    UserDataDefinition, VfsPathDto, Wire, announced_worker_protocol_version, check_when,
    command_category_warnings, decode_query, format_when_error,
    incompatible_worker_protocol_details, network_allows, newer_manifest_version, next_stream_id,
    parse_plugin_manifest, parse_revision_tag, plugin_host_args, plugin_runtime,
    renamed_manifest_field, revision_tag,
};

use crate::calls::replay;
use crate::files::text;

#[test]
fn the_functions_answer_as_in_typescript() {
    replay("contract-functions.jsonl", answer);
}

fn answer(name: &str, input: &Json) -> Json {
    match name {
        "decodeQuery" => decode_query(&text(input)).map_or(Json::Null, Json::Object),
        "parseRevisionTag" => {
            let revision = parse_revision_tag(&text(input));
            assert!(revision.is_none_or(
                |revision| parse_revision_tag(&revision_tag(revision)) == Some(revision)
            ));
            revision.map_or(Json::Null, |revision| revision.to_json())
        }
        "checkWhen" => {
            let source = text(input);
            match check_when(&source) {
                Ok(keys) => keys.to_json(),
                Err(error) => format_when_error(&source, &error).to_json(),
            }
        }
        "networkAllows" => {
            let [url, list] = items(input) else {
                panic!("not a pair")
            };
            Json::Bool(network_allows(&text(url), &texts(list)))
        }
        "categoryWarnings" => category_warnings(input),
        "pluginHostArgs" => {
            let [plugin, location, entry] = &texts(input)[..] else {
                panic!("not three")
            };
            let args = plugin_host_args(plugin, OsStr::new(location), entry);
            let args = args
                .into_iter()
                .map(|arg| arg.into_string().expect("Unicode"));
            args.collect::<Vec<_>>().to_json()
        }
        "renamedManifestField" => renamed_manifest_field(input).map_or(Json::Null, Json::from),
        "newerManifestVersion" => newer_manifest_version(input).map_or(Json::Null, Json::Number),
        "parsePluginManifest" => match parse_plugin_manifest(input.clone()) {
            Ok(manifest) => manifest.to_json(),
            Err(issues) => issues
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .to_json(),
        },
        "toRuntimePath" => plugin_runtime::VfsPath::from(read::<VfsPathDto>(input)).to_json(),
        "fromRuntimePath" => VfsPathDto::from(read::<plugin_runtime::VfsPath>(input)).to_json(),
        "announcedWorkerProtocolVersion" => announced_worker_protocol_version(input, "ready")
            .cloned()
            .unwrap_or_default(),
        "incompatibleWorkerProtocolDetails" => {
            Json::Object(incompatible_worker_protocol_details(Some(input), None))
        }
        "checkUserDataValue" => {
            let [key, value] = items(input) else {
                panic!("not a pair")
            };
            let definition =
                UserDataDefinition::find(USER_DATA_DEFINITIONS, &text(key)).expect("a known key");
            match definition.check_value(value.clone(), 300) {
                Ok(value) => Json::Object([("value", value)].into_iter().collect()),
                Err(problem) => problem.to_json(),
            }
        }
        "LinkFrameEncoder" => {
            let [kind, stream, length] = items(input) else {
                panic!("not three")
            };
            let kind = match read_number::<u64>(kind) {
                LINK_MESSAGE => LinkFrameKind::Message,
                LINK_DATA => LinkFrameKind::Data,
                LINK_END => LinkFrameKind::End,
                LINK_ABORT => LinkFrameKind::Abort,
                LINK_CREDIT => LinkFrameKind::Credit,
                LINK_CLOSE => LinkFrameKind::Close,
                kind => panic!("no kind {kind}"),
            };
            let [stream, length] = [stream, length].map(read_number::<u32>);
            let length = usize::try_from(length).expect("a length");
            match LinkFrameEncoder::default().header(kind, stream, length) {
                Ok(header) => header.map(u64::from).to_vec().to_json(),
                Err(error) => error.to_json(),
            }
        }
        "nextStreamId" => u64::from(next_stream_id(read_number(input))).to_json(),
        "LinkFrameDecoder" => frame_events(input),
        _ => panic!("no function {name}"),
    }
}

fn read<T: Wire>(json: &Json) -> T {
    T::read(json.clone()).expect("a valid value")
}

fn items(json: &Json) -> &[Json] {
    match json {
        Json::List(items) => items,
        _ => panic!("not a list: {json:?}"),
    }
}

fn texts(json: &Json) -> Vec<String> {
    items(json).iter().map(text).collect()
}

fn read_number<T: TryFrom<u64>>(json: &Json) -> T {
    T::try_from(read::<u64>(json))
        .ok()
        .expect("a number in range")
}

fn numbers<T: TryFrom<u64>>(json: &Json) -> Vec<T> {
    items(json).iter().map(read_number).collect()
}

fn category_warnings(input: &Json) -> Json {
    let field = |plugin: &Json, name: &str| {
        plugin
            .as_object()
            .and_then(|plugin| plugin.get(name))
            .cloned()
            .unwrap_or_default()
    };
    let plugins: Vec<(String, Vec<String>, Vec<String>)> = items(input)
        .iter()
        .map(|plugin| {
            let declared = items(&field(plugin, "declared"))
                .iter()
                .map(|category| text(&field(category, "id")))
                .collect();
            (
                text(&field(plugin, "pluginId")),
                declared,
                texts(&field(plugin, "used")),
            )
        })
        .collect();
    let sources: Vec<CategorySource<'_>> = plugins
        .iter()
        .map(|(plugin_id, declared, used)| CategorySource {
            plugin_id,
            declared: declared.iter().map(String::as_str).collect(),
            used: used.iter().map(String::as_str).collect(),
        })
        .collect();
    let warnings = command_category_warnings(&sources);
    warnings
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .to_json()
}

fn frame_events(input: &Json) -> Json {
    let bytes = |bytes: &[u8]| {
        let bytes = bytes.iter().map(|byte| u64::from(*byte));
        bytes.collect::<Vec<_>>().to_json()
    };
    let number = |number: u32| u64::from(number).to_json();
    let mut decoder = LinkFrameDecoder::default();
    let mut events = Vec::new();
    for chunk in items(input) {
        let chunk: Vec<u8> = numbers(chunk);
        let mut rest = chunk.as_slice();
        while let Some(event) = decoder.next(&mut rest) {
            events.push(Json::List(match event {
                LinkFrameEvent::Message { bytes: part, last } => {
                    vec!["message".into(), bytes(part), Json::Bool(last)]
                }
                LinkFrameEvent::Data {
                    stream,
                    bytes: part,
                } => vec!["data".into(), number(stream), bytes(part)],
                LinkFrameEvent::End { stream } => vec!["end".into(), number(stream)],
                LinkFrameEvent::Abort { stream } => vec!["abort".into(), number(stream)],
                LinkFrameEvent::Credit { stream, bytes } => {
                    vec!["credit".into(), number(stream), number(bytes)]
                }
                LinkFrameEvent::Close => vec!["close".into()],
                LinkFrameEvent::Invalid { reason } => vec!["invalid".into(), reason.to_json()],
            }));
        }
    }
    Json::List(events)
}
