//! Names, ids and what is decided by a name alone.

use fdash_domain::{
    EntryName, JobId, NameCharset, NameFilter, NameRules, OutputKind, PlanId, PluginId, ProviderId,
    RootId, UserId, VfsPath, is_partial_file_for, is_partial_location_allowed,
    is_upload_temp_file_name, is_windows_device_name, name_problem, numbered_names,
    partial_file_name, readable_text, safe_name, upload_temp_file_name,
};
use fdash_json::{Json, WireText};

use crate::calls::replay;
use crate::files::{folder, text};
use crate::read::{
    arguments, bytes, count, field, flag, index, items, list, name, path, value, wire_text,
};
use crate::read_job::job_id;
use crate::write::{ToJson, object, some};

#[test]
fn names_are_treated_as_in_typescript() {
    replay("domain/names.jsonl", answer);
}

#[test]
fn the_name_filter_meets_its_specification() {
    let list = std::fs::read_to_string(folder("name-filter.json")).expect("the list");
    let list = Json::parse(&list).expect("JSON");
    assert_ne!(items(&list).len(), 0);
    for case in items(&list) {
        let [name, query, expected] = arguments(case);
        let matches = NameFilter::new(&text(query)).matches(&text(name));
        assert_eq!(matches, flag(expected), "{case:?}");
    }
}

fn answer(function: &str, input: &Json) -> Json {
    match function {
        "parseEntryName" => match EntryName::from_text(&wire_text(input)) {
            Ok(name) => about(&name),
            error => error.json(),
        },
        "entryNameFromBytes" => EntryName::from_bytes(&bytes(input)).json(),
        "displayName" => readable_text(&wire_text(input)).json(),
        "numberedName" => {
            let [base, number] = arguments(input);
            // The list begins with the number 2.
            let place = usize::try_from(count(number)).expect("a small number") - 2;
            numbered_names(&name(base)).nth(place).json()
        }
        "nameRules" => {
            let [checked, rules] = arguments(input);
            name_rules(&name(checked), rules)
        }
        "matchesNameFilter" => {
            let [name, query] = arguments(input);
            NameFilter::new(&text(query)).matches(&text(name)).json()
        }
        "isPartialFileFor" => {
            let path = VfsPath::root(RootId::parse("media").expect("a valid id"));
            is_partial_file_for(&path.child(&name(input)), &job_id("job-1")).json()
        }
        "isPartialFileOfPath" => is_partial_file_for(&path(input), &job_id("job-1")).json(),
        "uploadTempFileName" => upload_temp_file_name(&text(input)).json(),
        "isUploadTempFileName" => is_upload_temp_file_name(&text(input)).json(),
        "isPartialLocationAllowed" => {
            let [partial, target, kind] = arguments(input);
            let kind = value(OutputKind::from_text, kind);
            is_partial_location_allowed(&path(partial), &path(target), kind).json()
        }
        "partialFileName" => {
            let numbers = list(input, count);
            let seq = numbers.first().expect("a number");
            partial_file_name(&job_id("job-1"), *seq, numbers.get(1).copied()).json()
        }
        _ => id(function, &text(input)),
    }
}

fn id(function: &str, value: &str) -> Json {
    match function {
        "parseRootId" => RootId::parse(value).json(),
        "parseProviderId" => ProviderId::parse(value).json(),
        "parseJobId" => JobId::parse(value).json(),
        "parsePlanId" => PlanId::parse(value).json(),
        "parseUserId" => UserId::parse(value).json(),
        "parsePluginId" => PluginId::parse(value).json(),
        _ => panic!("unknown function {function}"),
    }
}

fn about(name: &EntryName) -> Json {
    assert_eq!(EntryName::from_bytes(name.as_bytes()).as_ref(), Ok(name));
    assert_eq!(name.to_string(), readable_text(&name.to_text()));
    let (stem, extension) = name.split_extension();
    assert_eq!([stem, extension].concat(), name.as_bytes());
    // `.` and `..` are no names, so such a stem has no other way to a text.
    let stem = EntryName::from_bytes(stem).map_or_else(
        |_| WireText::from(String::from_utf8_lossy(stem).as_ref()),
        |stem| stem.to_text(),
    );
    object([
        ("name", some(name)),
        ("bytes", some(name.as_bytes())),
        ("escaped", some(&name.has_escaped_bytes())),
        ("hidden", some(&name.is_hidden())),
        ("stem", some(&stem)),
    ])
}

fn name_rules(name: &EntryName, rules: &Json) -> Json {
    let rules = NameRules {
        charset: value(NameCharset::from_text, field(rules, "charset")),
        requires_utf8: flag(field(rules, "requiresUtf8")),
        max_length: index(field(rules, "maxLength")),
    };
    object([
        ("problem", some(&name_problem(name, &rules))),
        ("safe", some(&safe_name(name, &rules))),
        ("device", some(&is_windows_device_name(name.as_bytes()))),
    ])
}
