//! What every route must do, for the routes of a module: the counterpart of `tests/api/dispatcher.rs`.

use std::sync::Arc;

use fdash_application::ports::RequestMeta;
use fdash_application::testing::{FakeIdentityProvider, FixedAccessPolicy, TestCore};
use fdash_application::use_cases::UseCases;
use fdash_contracts::{ApiError, ErrorCode, RouteName};
use fdash_domain::UserIdentity;
use fdash_json::Json;

use crate::modules::ModuleRoute;
use crate::{Answer, ApiRequest, CoreApi, CoreApiParts, EventListener, EventSource};

/// Nothing happens in these tests.
#[derive(Debug)]
struct NoEvents;

impl EventSource for NoEvents {
    fn subscribe(&self, _: EventListener) -> crate::EventSubscription {
        Box::new(())
    }
}

/// A core API on ports in memory that serves the routes of a module. The caller is the owner.
pub fn module_api(core: &TestCore, modules: Vec<ModuleRoute>) -> CoreApi {
    let deps = core.deps();
    CoreApi::new(CoreApiParts {
        identity: Arc::new(FakeIdentityProvider {
            fallback: Some(UserIdentity::owner()),
        }),
        logger: core.logger.clone(),
        clock: core.clock.clone(),
        tasks: Arc::new(core.tasks.clone()),
        events: Arc::new(NoEvents),
        mounts: deps.resolver.clone(),
        user_data: &[],
        modules,
        max_upload_bytes: 0,
        version: "test".into(),
        start_id: "start".into(),
        os_paths: Vec::new(),
        validate_responses: true,
        use_cases: UseCases::new(deps),
    })
}

/// What is wrong with the routes of a module: each must be refused without access after asking the policy, work with
/// access, and refuse a broken part of a request before it asks. `connect` makes the routes on a core it seeds,
/// `probe` a request for each that this core can answer (`None`: there is none, which is a problem too).
pub fn route_problems(
    connect: impl Fn(&TestCore) -> Vec<ModuleRoute>,
    probe: impl Fn(RouteName) -> Option<ApiRequest>,
) -> Vec<String> {
    let run = |access, name, request| {
        let core = TestCore::new(access);
        let api = module_api(&core, connect(&core));
        core.access.checks.take();
        let answer = core.run(api.call(name, request, &RequestMeta::default()));
        (answer, !core.access.checks.is_empty())
    };
    let names: Vec<_> = {
        let core = TestCore::new(FixedAccessPolicy::allow());
        connect(&core).iter().map(ModuleRoute::name).collect()
    };
    let mut problems = Vec::new();
    for name in names {
        let mut found = |problem: String| problems.push(format!("{}: {problem}", name.as_str()));
        let Some(request) = probe(name) else {
            found("has no probe".to_owned());
            continue;
        };
        let (denied, asked) = run(FixedAccessPolicy::deny(), name, request.clone());
        if code(&denied) != Some(ErrorCode::PermissionDenied) || !asked {
            found(format!("is not refused by the policy: {denied:?}"));
        }
        let (allowed, asked) = run(FixedAccessPolicy::allow(), name, request.clone());
        if allowed.is_err() || !asked {
            found(format!("does not work with access: {allowed:?}"));
        }
        for (part, broken) in broken_parts(name, &request) {
            let (refused, asked) = run(FixedAccessPolicy::allow(), name, broken);
            if code(&refused) != Some(ErrorCode::ValidationError) || asked {
                found(format!("takes broken {part}: {refused:?}"));
            }
        }
    }
    problems
}

fn code(answer: &Result<Answer, ApiError>) -> Option<ErrorCode> {
    answer.as_ref().err().map(|error| error.error.code)
}

/// The request with each part that the contract declares broken once.
fn broken_parts(name: RouteName, request: &ApiRequest) -> Vec<(&'static str, ApiRequest)> {
    let Some(route) = name.route() else {
        return Vec::new();
    };
    let broken = || Some(Json::from(42));
    let parts = [
        route.params.map(|_| {
            let params = broken();
            (
                "params",
                ApiRequest {
                    params,
                    ..request.clone()
                },
            )
        }),
        route.query.map(|_| {
            let query = broken();
            (
                "query",
                ApiRequest {
                    query,
                    ..request.clone()
                },
            )
        }),
        route.body.map(|_| {
            let body = broken();
            (
                "body",
                ApiRequest {
                    body,
                    ..request.clone()
                },
            )
        }),
    ];
    parts.into_iter().flatten().collect()
}
