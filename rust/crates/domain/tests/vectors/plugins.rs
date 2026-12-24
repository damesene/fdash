//! Plugins: versions, states, forms, file types and renditions; lists and limits of the domain.

use fdash_domain::{
    CONTENT_PROBE_BYTES, ConflictPolicy, ContentCandidate, ContentRule, ContentTest,
    DomainErrorCode, FormCheck, FormField, FormFieldKind, FormSchema, FormValue, FormValues,
    JobProgress, JobStatus, MAX_DOWNLOAD_ITEMS, MAX_DRAFT_SOURCES, MAX_LABEL_NAMES,
    MAX_MOUNT_DEPTH, MAX_TEMPLATE_OPERATIONS, MAX_UPLOAD_ITEMS, MagicBytes, NumberField, Plugin,
    PluginId, PluginSource, PluginStatus, RENDITION_BUCKETS, RenditionFormat, RenditionLimits,
    SemanticVersion, TextField, UserIdentity, VersionRange, hex_bytes, is_rendition_bucket,
    looks_like_text, probe_content, rendition_bucket_for, satisfies_range,
};
use fdash_json::Json;

use crate::calls::replay;
use crate::files::text;
use crate::read::{
    arguments, bytes, count, field, flag, index, integer, list, number, option, text_of, value,
    wire_text,
};
use crate::write::{ToJson, object, optional, some};

#[test]
fn plugins_are_treated_as_in_typescript() {
    replay("domain/plugins.jsonl", answer);
}

fn answer(function: &str, input: &Json) -> Json {
    match function {
        "compareVersions" => {
            let [left, right] = arguments(input);
            let versions = [left, right].map(|version| SemanticVersion::parse(&text(version)));
            match &versions {
                [Some(left), Some(right)] => (left.precedence(right) as i64).json(),
                _ => versions.map(|version| version.is_some()).as_slice().json(),
            }
        }
        "satisfiesRange" => {
            let [version, range] = arguments(input);
            let (version, range) = (text(version), text(range));
            object([
                ("valid", some(&VersionRange::parse(&range).is_some())),
                ("satisfied", some(&satisfies_range(&version, &range))),
            ])
        }
        "plugin" => plugin_changes(&plugin(input)),
        "checkFormValues" => {
            let [form, input, partial] = arguments(input);
            let mode = if flag(partial) {
                FormCheck::Partial
            } else {
                FormCheck::Complete
            };
            schema(form).check(input, mode).json()
        }
        "formSchema" => {
            let schema = schema(input);
            let secret: Vec<_> = schema.secret_fields().collect();
            object([
                ("defaults", some(&schema.defaults())),
                ("secret", some(&secret)),
            ])
        }
        "probeContent" => {
            let [head, candidates] = arguments(input);
            let (head, candidates) = (bytes(head), list(candidates, candidate));
            object([
                ("text", some(&looks_like_text(&head))),
                ("type", some(&probe_content(&head, &candidates))),
            ])
        }
        "hexBytes" => hex_bytes(&text(input)).json(),
        "renditionBucketFor" => {
            let edge = number(input);
            let whole = (edge.fract() == 0.0).then(|| index(input));
            let is_bucket = whole
                .and_then(|edge| u32::try_from(edge).ok())
                .is_some_and(is_rendition_bucket);
            object([
                ("bucket", some(&rendition_bucket_for(edge))),
                ("isBucket", some(&is_bucket)),
            ])
        }
        "constants" => constants(),
        _ => panic!("unknown function {function}"),
    }
}

fn plugin(json: &Json) -> Plugin {
    Plugin {
        id: PluginId::parse(&text_of(json, "id")).expect("a valid id"),
        version: text_of(json, "version"),
        source: value(PluginSource::from_text, field(json, "source")),
        status: value(PluginStatus::from_text, field(json, "status")),
        reason: option(json, "reason").map(text),
    }
}

fn plugin_changes(plugin: &Plugin) -> Json {
    let plugin = || plugin.clone();
    let auto_disabled = plugin().auto_disable("Crashed 3 times".to_owned());
    object([
        ("active", some(&plugin().is_active())),
        ("enabled", some(&plugin().enable())),
        ("disabled", some(&plugin().disable())),
        ("autoDisabled", some(&auto_disabled)),
        ("failed", some(&plugin().fail("No handshake".to_owned()))),
    ])
}

impl ToJson for Plugin {
    fn json(&self) -> Json {
        object([
            ("id", some(&self.id)),
            ("version", some(&self.version)),
            ("source", some(&self.source)),
            ("status", some(&self.status)),
            ("reason", optional(self.reason.as_ref())),
        ])
    }
}

fn schema(json: &Json) -> FormSchema {
    let properties = field(json, "properties").as_object().expect("an object");
    FormSchema {
        title: option(json, "title").map(wire_text),
        properties: properties
            .iter()
            .map(|(key, json)| (key.clone(), form_field(json)))
            .collect(),
        required: option(json, "required").map_or_else(Vec::new, |keys| list(keys, wire_text)),
    }
}

fn form_field(json: &Json) -> FormField {
    FormField {
        title: option(json, "title").map(wire_text),
        description: option(json, "description").map(wire_text),
        kind: form_field_kind(json),
    }
}

fn form_field_kind(json: &Json) -> FormFieldKind {
    let default = option(json, "default");
    let texts = |json: &Json| list(json, wire_text);
    match text_of(json, "type").as_str() {
        "string" => FormFieldKind::Text(TextField {
            default: default.map(wire_text),
            choices: option(json, "enum").map(texts),
            choice_titles: option(json, "enumTitles").map(texts),
            min_length: option(json, "minLength").map(count),
            max_length: option(json, "maxLength").map(count),
            secret: option(json, "secret").is_some_and(flag),
        }),
        "boolean" => FormFieldKind::Boolean {
            default: default.map(flag),
        },
        "array" => FormFieldKind::List {
            choices: option(field(json, "items"), "enum").map(texts),
            default: default.map(texts),
        },
        kind => FormFieldKind::Number(NumberField {
            whole: kind == "integer",
            default: default.map(number),
            minimum: option(json, "minimum").map(number),
            maximum: option(json, "maximum").map(number),
        }),
    }
}

impl ToJson for FormValues {
    fn json(&self) -> Json {
        let values = self.iter().map(|(key, value)| {
            let value = match value {
                FormValue::Text(text) => text.json(),
                FormValue::Number(number) => Json::Number(*number),
                FormValue::Boolean(flag) => flag.json(),
                FormValue::List(texts) => texts.json(),
            };
            (key.clone(), value)
        });
        Json::Object(values.collect())
    }
}

fn candidate(json: &Json) -> ContentCandidate<String> {
    let magic = |part: &Json| MagicBytes {
        offset: index(field(part, "offset")),
        bytes: bytes(field(part, "bytes")),
    };
    ContentCandidate {
        id: text_of(json, "id"),
        rules: list(field(json, "rules"), |rule| ContentRule {
            priority: integer(field(rule, "priority")),
            test: option(rule, "magic").map_or(ContentTest::Text, |parts| {
                ContentTest::Magic(list(parts, magic))
            }),
        }),
    }
}

fn constants() -> Json {
    let owner = UserIdentity::owner();
    let limits = RenditionLimits::default();
    object([
        ("errorCodes", some(DomainErrorCode::ALL)),
        ("conflictPolicies", some(ConflictPolicy::ALL)),
        ("jobStatuses", some(JobStatus::ALL)),
        ("pluginStatuses", some(PluginStatus::ALL)),
        ("renditionFormats", some(RenditionFormat::ALL)),
        ("renditionBuckets", some(RENDITION_BUCKETS.as_slice())),
        (
            "renditionLimits",
            Some(object([
                ("maxInputBytes", some(&limits.max_input_bytes)),
                ("callTimeoutMs", some(&limits.call_timeout_ms)),
            ])),
        ),
        ("initialProgress", some(&JobProgress::INITIAL)),
        (
            "owner",
            Some(object([
                ("id", some(&owner.id)),
                ("displayName", some(&owner.display_name)),
            ])),
        ),
        (
            "limits",
            some(
                [
                    CONTENT_PROBE_BYTES,
                    MAX_MOUNT_DEPTH,
                    MAX_LABEL_NAMES,
                    MAX_DRAFT_SOURCES,
                    MAX_TEMPLATE_OPERATIONS,
                    MAX_UPLOAD_ITEMS,
                    MAX_DOWNLOAD_ITEMS,
                ]
                .as_slice(),
            ),
        ),
    ])
}
