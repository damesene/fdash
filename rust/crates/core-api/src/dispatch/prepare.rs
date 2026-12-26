//! Checks the parts of a request against its route and finds the caller.

use std::mem;

use fdash_application::plugins::PluginCaller;
use fdash_application::ports::{IdentityProvider, RequestMeta};
use fdash_contracts::{
    DEVICE_KIND_HEADER, DEVICE_KIND_SCHEMA, Issue, ReadError, RevisionRule, Route, Schema, Wire,
};
use fdash_domain::{DeviceKind, DomainError, DomainErrorCode, UserIdentity};
use fdash_json::{Json, JsonObject};

/// The revision a change is based on (D2, ADR-0019; `If-Match` over HTTP).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BaseRevision {
    Revision(u64),
    /// The request names one that the transport could not read, and is refused.
    Unreadable,
}

/// A request's parts as a transport received them, before any validation. Over HTTP they are the path
/// parameters, the query, the JSON body and two headers; an in-process transport (a desktop shell)
/// passes the same values as plain data.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ApiRequest {
    pub params: Option<Json>,
    pub query: Option<Json>,
    pub body: Option<Json>,
    pub base_revision: Option<BaseRevision>,
    /// Client-chosen key that makes a mutating request idempotent (B3, ADR-0017; `Idempotency-Key`).
    pub idempotency_key: Option<String>,
    /// The kind of device it comes from (ADR-0053; `x-fdash-device`), as sent.
    pub device: Option<String>,
}

/// A request checked against its route contract, with the caller resolved. The parts are read as their
/// types by the handler that knows them.
#[derive(Debug)]
pub(crate) struct Input {
    caller: Option<UserIdentity>,
    params: Json,
    query: Json,
    body: Json,
    /// Present when the route requires it; absent on an optional route when the request creates the item.
    pub(crate) base_revision: Option<u64>,
    /// As sent; checked where the route uses it.
    pub(crate) idempotency_key: Option<String>,
    /// Not part of the fingerprint: it says which settings fit, not what is asked.
    device: Option<DeviceKind>,
}

impl Input {
    /// The caller; every route but those of the contracts with `identity: "none"` has one.
    pub(crate) fn caller(&self) -> Result<&UserIdentity, DomainError> {
        self.caller
            .as_ref()
            .ok_or_else(|| internal("the route has no caller"))
    }

    /// The caller of a plugin, with the kind of device whose settings hold.
    pub(crate) fn plugin_caller(&self) -> Result<PluginCaller, DomainError> {
        let device = self.device;
        let caller = self.caller()?.into();
        Ok(PluginCaller { device, ..caller })
    }

    /// The revision of a route that requires one.
    pub(crate) fn revision(&self) -> Result<u64, DomainError> {
        self.base_revision
            .ok_or_else(|| internal("the route has no revision"))
    }

    pub(crate) fn params<T: Wire>(&mut self) -> Result<T, DomainError> {
        read(&mut self.params)
    }

    pub(crate) fn query<T: Wire>(&mut self) -> Result<T, DomainError> {
        read(&mut self.query)
    }

    pub(crate) fn body<T: Wire>(&mut self) -> Result<T, DomainError> {
        read(&mut self.body)
    }

    /// Tells two requests under one idempotency key apart. It holds the request, not the caller or the
    /// key, which the scope already names.
    pub(crate) fn fingerprint(&self) -> String {
        let revision = self.base_revision.map(|revision| revision.to_string());
        let parts = [&self.params, &self.query, &self.body].map(Json::to_text);
        format!("{} {}", parts.join(" "), revision.unwrap_or_default())
    }
}

fn read<T: Wire>(part: &mut Json) -> Result<T, DomainError> {
    T::read(mem::take(part)).map_err(|error: ReadError| internal(&error.to_string()))
}

/// The contracts and this code disagree: a bug that every test of the route finds.
fn internal(problem: &str) -> DomainError {
    DomainError::new(
        DomainErrorCode::ProtocolError,
        format!("Internal: {problem}"),
    )
}

fn invalid(message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::ValidationError, message)
}

/// Checks a request against its route contract and resolves the caller, in the order every transport
/// shares: identity, revision, params, query, body, device.
pub(crate) async fn prepare(
    identity: &dyn IdentityProvider,
    route: &Route,
    request: ApiRequest,
    meta: &RequestMeta,
) -> Result<Input, DomainError> {
    let caller = if route.needs_identity {
        Some(identity.identify(meta).await?)
    } else {
        None
    };
    Ok(Input {
        caller,
        base_revision: read_revision(route.revision, request.base_revision)?,
        params: check_part(route.params, request.params, "params")?,
        query: check_part(route.query, request.query, "query")?,
        body: check_part(route.body, request.body, "body")?,
        idempotency_key: request.idempotency_key,
        device: read_device(request.device)?,
    })
}

/// One that this fdash has no set for gets the settings of Everywhere.
fn read_device(given: Option<String>) -> Result<Option<DeviceKind>, DomainError> {
    let Some(given) = given else {
        return Ok(None);
    };
    let device = DeviceKind::from_text(&given);
    if DEVICE_KIND_SCHEMA.check(Some(&given.into())).is_empty() {
        return Ok(device);
    }
    let message = format!("{DEVICE_KIND_HEADER} must be a short name, such as \"phone\"");
    Err(invalid(&message))
}

fn read_revision(
    rule: Option<RevisionRule>,
    given: Option<BaseRevision>,
) -> Result<Option<u64>, DomainError> {
    match (rule, given) {
        (None, _) | (Some(RevisionRule::Optional), None) => Ok(None),
        (Some(RevisionRule::Required), None) => {
            let message = "This change needs If-Match with the revision it is based on";
            Err(invalid(message).with_details([("reason", "ifMatchRequired".into())]))
        }
        (Some(_), Some(BaseRevision::Revision(revision))) => Ok(Some(revision)),
        (Some(_), Some(BaseRevision::Unreadable)) => {
            Err(invalid("If-Match must name one revision, such as \"3\""))
        }
    }
}

/// A part that the route does not declare is left out.
fn check_part(
    schema: Option<&'static Schema>,
    given: Option<Json>,
    part: &str,
) -> Result<Json, DomainError> {
    let Some(schema) = schema else {
        return Ok(Json::Null);
    };
    let value = match given {
        None | Some(Json::Null) => Json::Object(JsonObject::default()),
        Some(value) => value,
    };
    let issues = schema.check(Some(&value));
    if issues.is_empty() {
        return Ok(value);
    }
    let issues = issues.into_iter().map(|Issue { path, message }| {
        let fields = [("path", Json::from(path)), ("message", message.into())];
        Json::Object(fields.into_iter().collect())
    });
    Err(invalid(&format!("Invalid request {part}"))
        .with_details([("issues", Json::List(issues.collect()))]))
}
