//! Values between their JSON form and wasmtime's. The component tells the types, the runtime's schemas tell
//! which text is JSON (`type json = string` leaves no trace in a component); names follow ADR-0023.

use fdash_contracts::{Literal, Schema};
use fdash_json::{Json, JsonObject, WireText};
use wasmtime::component::{Type, Val};

const MAX_SAFE: u64 = (1 << 53) - 1;

pub(crate) type Converted<T> = Result<T, String>;

/// `list-dir` as `listDir`.
pub(crate) fn camel(kebab: &str) -> String {
    let mut parts = kebab.split('-');
    let first = parts.next().unwrap_or_default().to_owned();
    parts.fold(first, |mut name, part| {
        let mut letters = part.chars();
        name.extend(letters.next().map(|letter| letter.to_ascii_uppercase()));
        name.push_str(letters.as_str());
        name
    })
}

/// The schema of a field of an object.
pub(crate) fn field<'a>(schema: Option<&'a Schema>, name: &str) -> Option<&'a Schema> {
    match schema? {
        Schema::Object { fields, .. } => fields
            .iter()
            .find(|field| field.name == name)
            .map(|field| field.schema),
        Schema::Nullable(inner) => field(Some(inner), name),
        _ => None,
    }
}

fn item(schema: Option<&Schema>) -> Option<&Schema> {
    match schema? {
        Schema::List { item, .. } => Some(item),
        _ => None,
    }
}

fn not_null(schema: Option<&Schema>) -> Option<&Schema> {
    match schema? {
        Schema::Nullable(inner) => Some(inner),
        other => Some(other),
    }
}

fn case<'a>(schema: Option<&'a Schema>, tag: &str) -> Option<&'a Schema> {
    let Schema::Tagged { options, .. } = schema? else {
        return None;
    };
    let wanted = |value: &Literal| matches!(value, Literal::Text(text) if *text == tag);
    let option = options
        .iter()
        .find(|option| option.values.iter().any(wanted))?;
    field(Some(option.schema), "val")
}

fn text(value: &WireText) -> Converted<String> {
    value
        .clone()
        .into_string()
        .map_err(|_| "A text holds half of a character".to_owned())
}

fn whole(json: &Json) -> Converted<i64> {
    let number = json.as_number().ok_or("Expected a number")?;
    fdash_json::to_integer(number).ok_or_else(|| format!("Expected a whole number, got {number}"))
}

fn small<T: TryFrom<i64>>(json: &Json) -> Converted<T> {
    T::try_from(whole(json)?).map_err(|_| "A number is out of range".to_owned())
}

pub(crate) fn to_component(kind: &Type, json: &Json, schema: Option<&Schema>) -> Converted<Val> {
    Ok(match kind {
        Type::String if matches!(schema, Some(Schema::Json)) => Val::String(json.to_text()),
        Type::String => Val::String(text(json.as_text().ok_or("Expected a text")?)?),
        Type::Bool => match json {
            Json::Bool(value) => Val::Bool(*value),
            _ => return Err("Expected true or false".to_owned()),
        },
        Type::U8 => Val::U8(small(json)?),
        Type::U16 => Val::U16(small(json)?),
        Type::U32 => Val::U32(small(json)?),
        Type::U64 => Val::U64(small(json)?),
        Type::S32 => Val::S32(small(json)?),
        Type::S64 => Val::S64(whole(json)?),
        Type::Float64 => Val::Float64(json.as_number().ok_or("Expected a number")?),
        Type::List(list) => {
            let Json::List(items) = json else {
                return Err("Expected a list".to_owned());
            };
            let (kind, schema) = (list.ty(), item(schema));
            Val::List(
                items
                    .iter()
                    .map(|json| to_component(&kind, json, schema))
                    .collect::<Converted<_>>()?,
            )
        }
        Type::Record(record) => {
            let object = json.as_object().ok_or("Expected a record")?;
            let fields = record.fields().map(|part| {
                let name = camel(part.name);
                let value = object.get(&name).unwrap_or(&Json::Null);
                let value = to_component(&part.ty, value, field(schema, &name))
                    .map_err(|why| format!("{name}: {why}"))?;
                Ok((part.name.to_owned(), value))
            });
            Val::Record(fields.collect::<Converted<_>>()?)
        }
        Type::Variant(variant) => {
            let object = json.as_object().ok_or("Expected a variant")?;
            let tag = text(
                object
                    .get("tag")
                    .and_then(Json::as_text)
                    .ok_or("Expected a tag")?,
            )?;
            let found = variant.cases().find(|part| camel(part.name) == tag);
            let found = found.ok_or_else(|| format!("Unknown case '{tag}'"))?;
            let value = found.ty.as_ref().map(|kind| {
                to_component(
                    kind,
                    object.get("val").unwrap_or(&Json::Null),
                    case(schema, &tag),
                )
                .map(Box::new)
            });
            Val::Variant(found.name.to_owned(), value.transpose()?)
        }
        Type::Enum(all) => {
            let name = text(json.as_text().ok_or("Expected a name")?)?;
            let found = all.names().find(|wit| camel(wit) == name);
            Val::Enum(
                found
                    .ok_or_else(|| format!("Unknown value '{name}'"))?
                    .to_owned(),
            )
        }
        Type::Option(option) => {
            // A JSON value may be null itself; then the option is absent.
            if *json == Json::Null {
                Val::Option(None)
            } else {
                Val::Option(Some(Box::new(to_component(
                    &option.ty(),
                    json,
                    not_null(schema),
                )?)))
            }
        }
        _ => return Err("The interface has no values of this type".to_owned()),
    })
}

pub(crate) fn from_component(value: &Val, schema: Option<&Schema>) -> Converted<Json> {
    Ok(match value {
        Val::String(text) if matches!(schema, Some(Schema::Json)) => {
            Json::parse(text).map_err(|_| {
                format!(
                    "Not valid JSON: {}",
                    text.chars().take(80).collect::<String>()
                )
            })?
        }
        Val::String(text) => Json::from(text.as_str()),
        Val::Bool(value) => Json::Bool(*value),
        Val::U8(value) => Json::from(u32::from(*value)),
        Val::U16(value) => Json::from(u32::from(*value)),
        Val::U32(value) => Json::from(*value),
        Val::S32(value) => Json::Number(f64::from(*value)),
        Val::U64(value) if *value <= MAX_SAFE => {
            Json::Number(fdash_json::from_integer(value.cast_signed()))
        }
        Val::S64(value) if value.unsigned_abs() <= MAX_SAFE => {
            Json::Number(fdash_json::from_integer(*value))
        }
        Val::U64(_) | Val::S64(_) => {
            return Err("A number is larger than JSON carries exactly".to_owned());
        }
        Val::Float64(value) => Json::Number(*value),
        Val::List(items) => {
            let schema = item(schema);
            Json::List(
                items
                    .iter()
                    .map(|value| from_component(value, schema))
                    .collect::<Converted<_>>()?,
            )
        }
        Val::Record(fields) => {
            let present = fields
                .iter()
                .filter(|(_, value)| !matches!(value, Val::Option(None)));
            let fields = present.map(|(name, value)| {
                let name = camel(name);
                let value = from_component(value, field(schema, &name))
                    .map_err(|why| format!("{name}: {why}"))?;
                Ok((name, value))
            });
            Json::Object(fields.collect::<Converted<JsonObject>>()?)
        }
        Val::Variant(name, value) => {
            let tag = camel(name);
            let schema = case(schema, &tag);
            let value = value
                .as_ref()
                .map(|value| from_component(value, schema))
                .transpose()?;
            let fields = [
                Some(("tag", Json::from(tag))),
                value.map(|value| ("val", value)),
            ];
            Json::Object(fields.into_iter().flatten().collect())
        }
        Val::Enum(name) => Json::from(camel(name)),
        Val::Option(None) => Json::Null,
        Val::Option(Some(value)) => from_component(value, not_null(schema))?,
        _ => return Err("The interface has no values of this type".to_owned()),
    })
}

#[cfg(test)]
mod tests {
    use wasmtime::component::Component;
    use wasmtime::component::types::ComponentItem;

    use super::*;
    use crate::engine::engine;

    /// The committed test plugin, for the types it takes: only a component has any.
    const PLUGIN: &[u8] = include_bytes!("../../../../tooling/wasm-test-plugin/plugin.wasm");

    fn json(text: &str) -> Json {
        Json::parse(text).unwrap()
    }

    fn told(value: &Val, schema: Option<&Schema>) -> Converted<String> {
        from_component(value, schema).map(|json| json.to_text())
    }

    /// A type and everything inside it.
    fn within(kind: Type) -> Vec<Type> {
        let parts: Vec<Type> = match &kind {
            Type::Record(record) => record.fields().map(|field| field.ty).collect(),
            Type::List(list) => vec![list.ty()],
            Type::Option(option) => vec![option.ty()],
            Type::Result(result) => result.ok().into_iter().chain(result.err()).collect(),
            _ => Vec::new(),
        };
        let mut all: Vec<Type> = parts.into_iter().flat_map(within).collect();
        all.push(kind);
        all
    }

    /// The first type that a function of the plugin or of fdash takes or answers and that is wanted.
    fn used(wanted: impl Fn(&Type) -> bool) -> Type {
        let engine = engine().unwrap();
        let plugin = Component::new(&engine, PLUGIN).unwrap().component_type();
        for (_, item) in plugin.exports(&engine).chain(plugin.imports(&engine)) {
            let ComponentItem::ComponentInstance(interface) = item.ty else {
                continue;
            };
            for (_, item) in interface.exports(&engine) {
                let ComponentItem::ComponentFunc(function) = item.ty else {
                    continue;
                };
                let kinds = function.params().map(|(_, kind)| kind);
                let kinds = kinds.chain(function.results()).flat_map(within);
                if let Some(found) = kinds.into_iter().find(|kind| wanted(kind)) {
                    return found;
                }
            }
        }
        panic!("the plugin uses no such type")
    }

    /// To a component, a record that got an optional field later is one with a field it does not know. The guard of the
    /// API (`tooling/api-guard`) calls that compatible also for the records that go both ways, which are these.
    #[test]
    fn a_field_that_the_component_does_not_know_is_left_out() {
        for (field, text) in [
            (
                "writable",
                r#"{"name":{"tag":"text","val":"a"},"kind":"file"}"#,
            ),
            ("entries", r#"{"entries":[]}"#),
            ("mounts", r#"{"rootId":"a","mounts":[],"segments":[]}"#),
            ("provider-id", r#"{"source":[],"providerId":"a"}"#),
            ("value", r#"{"name":"a","value":"b"}"#),
        ] {
            let record = used(
                |kind| matches!(kind, Type::Record(record) if record.fields().any(|part| part.name == field)),
            );
            let known = to_component(&record, &json(text), None).unwrap();
            let later = text.replacen('{', r#"{"later":true,"#, 1);
            assert_eq!(
                to_component(&record, &json(&later), None).unwrap(),
                known,
                "{field}"
            );
        }
    }

    #[test]
    fn an_unknown_case_is_refused() {
        let segment = used(|kind| matches!(kind, Type::Variant(_)));
        let into = |text| to_component(&segment, &json(text), None);
        let text = Val::Variant(
            "text".to_owned(),
            Some(Box::new(Val::String("a".to_owned()))),
        );
        assert_eq!(into(r#"{"tag":"text","val":"a"}"#).unwrap(), text);
        let refused = into(r#"{"tag":"nothing","val":"a"}"#).unwrap_err();
        assert_eq!(refused, "Unknown case 'nothing'");
        assert_eq!(into(r#"{"val":"a"}"#).unwrap_err(), "Expected a tag");
    }

    #[test]
    fn an_unknown_value_of_an_enum_is_refused() {
        let context =
            |kind: &Type| matches!(kind, Type::Enum(all) if all.names().any(|name| name == "host"));
        let context = used(context);
        let into = |text| to_component(&context, &json(text), None);
        let known = Val::Enum("host".to_owned());
        assert_eq!(into(r#""host""#).unwrap(), known);
        let refused = into(r#""nowhere""#).unwrap_err();
        assert_eq!(refused, "Unknown value 'nowhere'");
    }

    #[test]
    fn whole_numbers_are_exact_or_refused() {
        let most = MAX_SAFE.cast_signed();
        assert_eq!(told(&Val::U64(MAX_SAFE), None).unwrap(), "9007199254740991");
        assert_eq!(told(&Val::S64(-most), None).unwrap(), "-9007199254740991");
        for value in [
            Val::U64(MAX_SAFE + 1),
            Val::U64(1 << 60),
            Val::S64(-most - 1),
        ] {
            assert!(told(&value, None).unwrap_err().contains("larger than JSON"));
        }
        let into = |text| to_component(&Type::U64, &json(text), None);
        assert_eq!(into("5").unwrap(), Val::U64(5));
        for text in ["-1", "0.5", "\"5\"", "null"] {
            into(text).unwrap_err();
        }
    }

    #[test]
    fn json_is_text_inside() {
        let schema = Some(&Schema::Json);
        let text = r#"{"selection":[1,"x"]}"#;
        let inside = Val::String(text.to_owned());
        assert_eq!(
            to_component(&Type::String, &json(text), schema).unwrap(),
            inside
        );
        assert_eq!(told(&inside, schema).unwrap(), text);
        let broken = Val::String("{nope".to_owned());
        assert_eq!(told(&broken, schema).unwrap_err(), "Not valid JSON: {nope");
        assert_eq!(told(&broken, None).unwrap(), r#""{nope""#);
    }

    #[test]
    fn names_are_camel_case_outside_and_an_absent_option_is_no_field() {
        let nothing = || Val::Option(None);
        let record = Val::Record(vec![
            ("mtime-ms".to_owned(), nothing()),
            (
                "child-count".to_owned(),
                Val::Option(Some(Box::new(Val::U32(2)))),
            ),
            ("kind".to_owned(), Val::Enum("not-found".to_owned())),
        ]);
        let case = Val::Variant("start-task".to_owned(), Some(Box::new(record)));
        assert_eq!(
            told(&case, None).unwrap(),
            r#"{"tag":"startTask","val":{"childCount":2,"kind":"notFound"}}"#
        );
        let empty = Val::Variant("none".to_owned(), None);
        assert_eq!(told(&empty, None).unwrap(), r#"{"tag":"none"}"#);
        // In a list or alone there is no field to leave out.
        assert_eq!(told(&Val::List(vec![nothing()]), None).unwrap(), "[null]");
    }
}
