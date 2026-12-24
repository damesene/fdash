//! The text form of paths and how paths relate.

use fdash_domain::{
    MountSpec, ProviderId, VfsPath, decode_segment, encode_segment, mount_chain, path_contains,
    path_key, path_lineage,
};
use fdash_json::Json;

use crate::calls::replay;
use crate::files::text;
use crate::read::{arguments, field, flag, name, path, text_of};
use crate::write::{ToJson, object, some};

#[test]
fn paths_are_treated_as_in_typescript() {
    replay("domain/paths.jsonl", answer);
}

fn answer(function: &str, input: &Json) -> Json {
    match function {
        "encodeSegment" => encode_segment(&name(input)).json(),
        "decodeSegment" => decode_segment(&text(input)).json(),
        "parseText" => match VfsPath::parse_text(&text(input)) {
            Ok(path) => about(&path),
            error => error.json(),
        },
        "parsedText" => VfsPath::parse_text(&text(input)).json(),
        "resolveText" => {
            let [base, relative] = arguments(input);
            path(base).resolve_text(&text(relative)).json()
        }
        "mountRoot" => {
            let mount = MountSpec {
                source: path(field(input, "source")),
                provider_id: ProviderId::parse(&text_of(input, "providerId")).expect("a valid id"),
            };
            VfsPath::mount_root(mount).json()
        }
        "pathRelation" => {
            let [a, b, case_sensitive] = arguments(input);
            relation(&path(a), &path(b), flag(case_sensitive))
        }
        _ => panic!("unknown function {function}"),
    }
}

fn about(path: &VfsPath) -> Json {
    object([
        ("text", some(path)),
        ("rootId", some(path.root_id())),
        ("rootKey", some(path.root_key())),
        ("rootPath", some(&path.root_path())),
        ("segments", some(path.segments())),
        ("pathText", some(&path.path_text())),
        ("name", some(&path.name())),
        ("parent", some(&path.parent())),
        ("isRoot", some(&path.is_root())),
        ("mountDepth", some(&path.mount_depth())),
        ("mountChain", some(&mount_chain(path))),
        ("lineage", some(&path_lineage(path).collect::<Vec<_>>())),
    ])
}

fn relation(a: &VfsPath, b: &VfsPath, case_sensitive: bool) -> Json {
    object([
        ("equals", some(&(a == b))),
        ("contains", some(&a.contains(b))),
        ("isAncestorOf", some(&a.is_ancestor_of(b))),
        ("relativeSegments", some(&a.relative_segments(b))),
        ("pathContains", some(&path_contains(a, b, case_sensitive))),
        ("pathKey", some(&path_key(a, case_sensitive))),
    ])
}
