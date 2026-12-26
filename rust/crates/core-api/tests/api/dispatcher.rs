//! What every route must do: refuse without access, and check each part of a request.

use fdash_application::ports::{LogLevel, RequestMeta};
use fdash_application::testing::FixedAccessPolicy;
use fdash_contracts::{ApiError, ErrorCode, ROUTES, RouteName};
use fdash_core_api::{ApiRequest, BaseRevision, is_core_route};
use fdash_domain::{DomainError, DomainErrorCode, UserIdentity};
use fdash_json::Json;

use crate::support::fixture::{OS_ROOT, TestApi, json};
use crate::support::probes::{Probe, Verdict, outcome, probe};

fn api_with(access: FixedAccessPolicy) -> TestApi {
    TestApi::with(access, Some(UserIdentity::owner()))
}

fn names(public: bool) -> impl Iterator<Item = RouteName> {
    // Those of modules are tested in the modules (`fdash_core_api::testing::route_problems`).
    let names = ROUTES.iter().map(|route| route.name);
    let names = names.filter(|name| is_core_route(*name));
    names.filter(move |name| probe(*name).public == public)
}

// A3 for the core API: every route reaches its use case's access check. Under a deny-all policy a route
// refuses or shows nothing, and the policy was asked; under allow-all the same request is not refused,
// so the refusal comes from the policy and not from the request.

#[test]
fn every_route_refuses_or_hides_everything_under_a_deny_all_policy() {
    for name in names(false) {
        let api = api_with(FixedAccessPolicy::deny());
        let verdict = probe(name).run(&api, name);
        let refused = [Verdict::Denied, Verdict::NothingVisible];
        assert!(refused.contains(&verdict), "{name:?}: {verdict:?}");
        assert!(
            !api.core.access.checks.is_empty(),
            "{name:?} asks no policy"
        );
    }
}

#[test]
fn no_route_is_refused_under_an_allow_all_policy() {
    for name in names(false) {
        let verdict = probe(name).run(&TestApi::new(), name);
        let refused = [Verdict::Denied, Verdict::NothingVisible];
        assert!(!refused.contains(&verdict), "{name:?}: {verdict:?}");
        // The probe itself is valid.
        let invalid = Verdict::Failed(ErrorCode::ValidationError);
        let answers_unknown_question = name == RouteName::AnswerJob;
        assert!(answers_unknown_question || verdict != invalid, "{name:?}");
    }
}

#[test]
fn public_routes_need_no_access_check() {
    for name in names(true) {
        let api = api_with(FixedAccessPolicy::deny());
        assert_eq!(probe(name).run(&api, name), Verdict::Allowed, "{name:?}");
        assert!(api.core.access.checks.is_empty(), "{name:?}");
    }
}

fn error_of<T: std::fmt::Debug>(outcome: Result<T, ApiError>) -> ApiError {
    outcome.unwrap_err()
}

/// Every request part a contract declares is validated before anything runs.
#[test]
fn routes_refuse_an_invalid_part_before_any_access_check() {
    for route in ROUTES.iter().filter(|route| is_core_route(route.name)) {
        let declared = [
            ("params", route.params.is_some()),
            ("query", route.query.is_some()),
            ("body", route.body.is_some()),
        ];
        for (part, _) in declared.into_iter().filter(|(_, declared)| *declared) {
            let name = route.name;
            let api = TestApi::new();
            // The probe's valid request with this one part broken: for a stream route, whose parts are
            // objects, by leaving out what it needs.
            let broken = json(if Probe::is_stream(name) { "{}" } else { "42" });
            let mut probe = probe(name);
            let request = &mut probe.request;
            match part {
                "params" => request.params = Some(broken),
                "query" => request.query = Some(broken),
                _ => request.body = Some(broken),
            }
            let error = if Probe::is_stream(name) {
                error_of(outcome(probe.stream(&api, name)))
            } else {
                error_of(api.call(name, probe.request))
            };
            assert_eq!(error.error.code, ErrorCode::ValidationError, "{name:?}");
            let message = error.error.message.to_string_lossy();
            assert_eq!(message, format!("Invalid request {part}"), "{name:?}");
            let details = error.error.details.unwrap();
            assert_ne!(details.get("issues"), Some(&json("[]")), "{name:?}");
            assert!(details.get("issues").is_some(), "{name:?}");
            assert!(api.core.access.checks.is_empty(), "{name:?}");
        }
    }
}

fn save_notes(base_revision: Option<BaseRevision>) -> ApiRequest {
    ApiRequest {
        params: Some(json(r#"{"key":"notes"}"#)),
        body: Some(json(r#"{"value":["n"]}"#)),
        base_revision,
        ..ApiRequest::default()
    }
}

#[test]
fn a_change_needs_the_revision_it_is_based_on() {
    let api = TestApi::new();
    let save = |revision| api.call(RouteName::SaveUserDocument, save_notes(revision));
    let missing = error_of(save(None));
    assert_eq!(missing.error.code, ErrorCode::ValidationError);
    let reason = missing.error.details.unwrap();
    assert_eq!(reason.get("reason"), Some(&Json::from("ifMatchRequired")));
    let unreadable = error_of(save(Some(BaseRevision::Unreadable)));
    assert_eq!(unreadable.error.code, ErrorCode::ValidationError);

    let first = save(Some(BaseRevision::Revision(0)));
    assert_eq!(first.unwrap().revision, Some(1));
    let stale = error_of(save(Some(BaseRevision::Revision(0))));
    assert_eq!(stale.error.code, ErrorCode::Conflict);
}

#[test]
fn a_device_is_named_by_a_short_word_known_or_not() {
    let api = api_with(FixedAccessPolicy::allow());
    let me = |device: &str| {
        let request = ApiRequest {
            device: Some(device.to_owned()),
            ..ApiRequest::default()
        };
        api.call(RouteName::Me, request)
    };
    for known_or_not in ["phone", "watch-2"] {
        assert!(me(known_or_not).is_ok(), "{known_or_not}");
    }
    for malformed in ["", "Phone", "a phone", "phone, phone"] {
        let error = error_of(me(malformed));
        assert_eq!(error.error.code.as_str(), "VALIDATION_ERROR", "{malformed}");
    }
}

#[test]
fn a_request_without_a_caller_is_refused_but_the_health_check_answers() {
    let api = TestApi::with(FixedAccessPolicy::allow(), None);
    let me = error_of(api.call(RouteName::Me, ApiRequest::default()));
    assert_eq!(me.error.code, ErrorCode::PermissionDenied);
    let health = api.call(RouteName::Health, ApiRequest::default()).unwrap();
    let text = health.text.unwrap();
    assert_eq!(text, r#"{"status":"ok","version":"test"}"#);
    let identified = api.core.run(api.api.identify(&RequestMeta::default()));
    assert!(identified.is_err());
}

fn draft(kind: &str, key: &str) -> ApiRequest {
    ApiRequest {
        body: Some(json(&format!(
            r#"{{"kind":"{kind}","sources":[{{file}}]}}"#
        ))),
        idempotency_key: Some(key.into()),
        ..ApiRequest::default()
    }
}

/// ADR-0017.
#[test]
fn a_repeated_key_is_answered_with_the_first_outcome_and_acts_once() {
    let api = TestApi::new();
    let create = |kind, key| api.call(RouteName::CreateDraft, draft(kind, key));
    let bad = error_of(create("copy", "bad key"));
    assert_eq!(bad.error.code, ErrorCode::ValidationError);

    let first = create("copy", "draft-0001");
    assert_eq!(create("copy", "draft-0001"), first);
    let other = error_of(create("cut", "draft-0001"));
    assert_eq!(other.error.code, ErrorCode::Conflict);

    let count = || {
        let jobs = api.call(RouteName::ListJobs, ApiRequest::default());
        let jobs = jobs.unwrap().text.unwrap();
        let jobs = Json::parse(str::from_utf8(&jobs).unwrap()).unwrap();
        let Some(Json::List(jobs)) = jobs.as_object().unwrap().get("jobs").cloned() else {
            panic!("jobs is a list");
        };
        jobs.len()
    };
    let before = count();
    assert_eq!(create("copy", "draft-0001"), first);
    assert_eq!(count(), before);
    create("copy", "draft-0002").unwrap();
    assert_eq!(count(), before + 1);
}

#[test]
fn a_key_is_ignored_on_a_request_that_changes_nothing() {
    let request = ApiRequest {
        idempotency_key: Some("bad key".into()),
        ..probe(RouteName::Stat).request
    };
    assert!(TestApi::new().call(RouteName::Stat, request).is_ok());
}

#[test]
fn error_bodies_redact_the_os_paths_of_roots_and_are_logged() {
    let api = TestApi::new();
    let message = format!("EACCES {OS_ROOT}/docs/a.txt");
    let error = DomainError::new(DomainErrorCode::PermissionDenied, message)
        .with_details([("osPath", format!("{OS_ROOT}/docs").into())]);
    let body = api.api.error_body(&error).error;
    assert_eq!(body.code, ErrorCode::PermissionDenied);
    assert_eq!(body.message.to_string_lossy(), "EACCES <root>/docs/a.txt");
    assert!(body.details.unwrap().is_empty());
    let records = api.core.logger.records.all();
    assert!(records.iter().any(|record| record.level == LogLevel::Warn));
}
