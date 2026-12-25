//! The check of the values of a plugin form.

use fdash_domain::{
    FormCheck, FormFieldKind, FormSchema, FormValue, FormValues, NumberField, TextField,
};
use fdash_json::Json;

fn text(field: TextField) -> FormFieldKind {
    FormFieldKind::Text(field)
}

fn schema() -> FormSchema {
    let name = TextField {
        min_length: Some(1),
        max_length: Some(8),
        ..TextField::default()
    };
    let level = NumberField {
        whole: true,
        default: Some(6.0),
        minimum: Some(0.0),
        maximum: Some(9.0),
    };
    let mode = TextField {
        choices: Some(vec!["a".into(), "b".into()]),
        default: Some("a".into()),
        ..TextField::default()
    };
    let tags = FormFieldKind::List {
        choices: Some(vec!["x".into(), "y".into()]),
        default: None,
    };
    let api_key = TextField {
        secret: true,
        ..TextField::default()
    };
    let fast = FormFieldKind::Boolean {
        default: Some(false),
    };
    let fields = [
        ("name", text(name)),
        ("level", FormFieldKind::Number(level)),
        ("ratio", FormFieldKind::Number(NumberField::default())),
        ("fast", fast),
        ("mode", text(mode)),
        ("tags", tags),
        ("apiKey", text(api_key)),
    ];
    FormSchema {
        title: None,
        properties: fields
            .into_iter()
            .map(|(key, kind)| (key, kind.into()))
            .collect(),
        required: vec!["name".into()],
    }
}

fn json(text: &str) -> Json {
    Json::parse(text).expect("a JSON text")
}

/// The refused fields as `field: message`.
fn problems(input: &Json, mode: FormCheck) -> Vec<String> {
    let Err(error) = schema().check(input, mode) else {
        return Vec::new();
    };
    let details = error.details.expect("the problems");
    let Some(Json::List(problems)) = details.get("problems") else {
        return Vec::new();
    };
    let field = |problem: &Json, key| {
        let text = problem.as_object()?.get(key)?.as_text()?;
        Some(text.to_string_lossy().into_owned())
    };
    let described = problems.iter().filter_map(|problem| {
        let (key, message) = (field(problem, "key")?, field(problem, "message")?);
        Some(format!("{key}: {message}"))
    });
    described.collect()
}

fn complete(input: &str) -> Vec<String> {
    problems(&json(input), FormCheck::Complete)
}

#[test]
fn answers_the_values_a_schema_allows() {
    let input =
        r#"{"name":"ab","level":3,"ratio":0.5,"fast":true,"mode":"b","tags":["y"],"apiKey":"k"}"#;
    let expected: FormValues = [
        ("name", FormValue::Text("ab".into())),
        ("level", FormValue::Number(3.0)),
        ("ratio", FormValue::Number(0.5)),
        ("fast", FormValue::Boolean(true)),
        ("mode", FormValue::Text("b".into())),
        ("tags", FormValue::List(vec!["y".into()])),
        ("apiKey", FormValue::Text("k".into())),
    ]
    .into_iter()
    .collect();
    assert_eq!(
        schema().check(&json(input), FormCheck::Complete),
        Ok(expected)
    );
}

#[test]
fn refuses_wrong_types_ranges_choices_and_unknown_fields_one_problem_per_field() {
    let input = r#"{"name":"","level":2.5,"ratio":"1","fast":1,"mode":"c","tags":["z"],"other":1}"#;
    assert_eq!(
        complete(input),
        [
            "name: At least 1 character",
            "level: A whole number is expected",
            "ratio: A number is expected",
            "fast: Yes or no is expected",
            "mode: Not one of the choices",
            "tags: Not a choice: z",
            "other: Unknown field",
        ]
    );
    assert_eq!(complete(r#"{"name":"x","level":10}"#), ["level: At most 9"]);
    let fields = [("name", Json::from("x")), ("ratio", Json::Number(f64::NAN))];
    let not_a_number = Json::Object(fields.into_iter().collect());
    assert_eq!(
        problems(&not_a_number, FormCheck::Complete),
        ["ratio: A number is expected"]
    );
    for no_object in ["[]", "null"] {
        let input = json(no_object);
        assert!(schema().check(&input, FormCheck::Complete).is_err());
        assert!(complete(no_object).is_empty(), "{no_object}");
    }
}

#[test]
fn requires_the_required_fields_unless_the_check_is_partial() {
    let input = r#"{"level":1}"#;
    assert_eq!(complete(input), ["name: Required"]);
    let partial = problems(&json(input), FormCheck::Partial);
    assert!(partial.is_empty(), "{partial:?}");
}

#[test]
fn lists_the_declared_defaults_and_the_secret_fields() {
    let expected: FormValues = [
        ("level", FormValue::Number(6.0)),
        ("fast", FormValue::Boolean(false)),
        ("mode", FormValue::Text("a".into())),
    ]
    .into_iter()
    .collect();
    let schema = schema();
    assert_eq!(schema.defaults(), expected);
    let secret: Vec<_> = schema.secret_fields().cloned().collect();
    assert_eq!(secret, ["apiKey"]);
}
