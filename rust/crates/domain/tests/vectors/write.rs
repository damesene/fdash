//! The JSON the TypeScript side writes for a domain value.

use std::sync::Arc;

use fdash_domain::{
    ClipboardMode, ConflictPolicy, ConflictResolution, DomainError, DomainErrorCode, EntryKind,
    EntryName, JobId, JobKind, JobPhase, JobStatus, MountSpec, NameProblem, Operation, Plan,
    PlanId, PlanOrigin, PluginId, PluginSource, PluginStatus, ProviderId, RenditionFormat, RootId,
    RootKey, StepRef, UserId, VfsPath,
};
use fdash_json::{Json, WireText, from_integer};

pub(crate) trait ToJson {
    fn json(&self) -> Json;
}

/// An object without the fields that are `None`, as a TypeScript object lacks absent ones.
pub(crate) fn object<const N: usize>(fields: [(&str, Option<Json>); N]) -> Json {
    let present = fields
        .into_iter()
        .filter_map(|(key, value)| Some((key, value?)));
    Json::Object(present.collect())
}

#[expect(
    clippy::unnecessary_wraps,
    reason = "`object` takes what may be absent"
)]
pub(crate) fn some<T: ToJson + ?Sized>(value: &T) -> Option<Json> {
    Some(value.json())
}

pub(crate) fn optional<T: ToJson>(value: Option<&T>) -> Option<Json> {
    value.map(ToJson::json)
}

/// `true`, or no field.
pub(crate) fn set(flag: bool) -> Option<Json> {
    flag.then_some(Json::Bool(true))
}

impl<T: ToJson + ?Sized> ToJson for &T {
    fn json(&self) -> Json {
        (*self).json()
    }
}

impl<T: ToJson + ?Sized> ToJson for Arc<T> {
    fn json(&self) -> Json {
        (**self).json()
    }
}

impl<T: ToJson> ToJson for Option<T> {
    fn json(&self) -> Json {
        self.as_ref().map_or(Json::Null, ToJson::json)
    }
}

impl<T: ToJson> ToJson for [T] {
    fn json(&self) -> Json {
        Json::List(self.iter().map(ToJson::json).collect())
    }
}

impl<T: ToJson> ToJson for Vec<T> {
    fn json(&self) -> Json {
        self.as_slice().json()
    }
}

impl<T: ToJson> ToJson for Result<T, DomainError> {
    fn json(&self) -> Json {
        match self {
            Ok(value) => object([("ok", some(&true)), ("value", some(value))]),
            Err(error) => object([("ok", some(&false)), ("error", some(error))]),
        }
    }
}

macro_rules! written_as {
    ($($type:ty: $value:ident => $json:expr;)+) => {
        $(impl ToJson for $type {
            fn json(&self) -> Json {
                let $value = self;
                $json
            }
        })+
    };
}

macro_rules! written_as_text {
    ($($type:ty),+ $(,)?) => {
        $(impl ToJson for $type {
            fn json(&self) -> Json {
                self.as_str().into()
            }
        })+
    };
}

fn whole(value: impl TryInto<i64>) -> Json {
    let value = value
        .try_into()
        .unwrap_or_else(|_| panic!("a large number"));
    Json::Number(from_integer(value))
}

written_as! {
    bool: value => Json::Bool(*value);
    u8: value => whole(*value);
    u32: value => whole(*value);
    u64: value => whole(*value);
    i64: value => whole(*value);
    usize: value => whole(*value);
    str: value => value.into();
    String: value => value.as_str().into();
    WireText: value => value.clone().into();
    Json: value => value.clone();
    EntryName: name => name.to_text().into();
    VfsPath: path => path.to_string().into();
}

written_as_text!(
    ClipboardMode,
    ConflictPolicy,
    ConflictResolution,
    DomainErrorCode,
    EntryKind,
    JobId,
    JobKind,
    JobPhase,
    JobStatus,
    NameProblem,
    PlanId,
    PluginId,
    PluginSource,
    PluginStatus,
    ProviderId,
    RenditionFormat,
    RootId,
    RootKey,
    StepRef,
    UserId,
);

impl ToJson for DomainError {
    fn json(&self) -> Json {
        object([
            ("code", some(&self.code)),
            ("message", some(&self.message)),
            ("details", self.details.clone().map(Json::Object)),
        ])
    }
}

impl ToJson for MountSpec {
    fn json(&self) -> Json {
        object([
            ("source", some(&self.source)),
            ("providerId", some(&self.provider_id)),
        ])
    }
}

impl ToJson for Operation {
    fn json(&self) -> Json {
        let kind = Some(self.operation_type().as_str().into());
        match self {
            Self::Mkdir { path } | Self::Delete { path } => {
                object([("type", kind), ("path", some(path))])
            }
            Self::Copy { from, to } | Self::Move { from, to } => {
                object([("type", kind), ("from", some(from)), ("to", some(to))])
            }
            Self::Rename { path, new_name } => object([
                ("type", kind),
                ("path", some(path)),
                ("newName", some(new_name)),
            ]),
            Self::WriteFile { path, content } => object([
                ("type", kind),
                ("path", some(path)),
                ("content", some(content.as_bytes())),
            ]),
            Self::EditFile(_) => panic!("The recorded answers know no edit"),
            Self::Plugin(operation) => object([
                ("type", kind),
                ("pluginId", some(&operation.plugin_id)),
                ("operationId", some(&operation.operation_id)),
                ("input", some(&operation.input)),
                ("inputs", some(&operation.inputs)),
                ("declaredOutputs", some(&operation.declared_outputs)),
            ]),
        }
    }
}

impl ToJson for Plan {
    fn json(&self) -> Json {
        let origin = match &self.origin {
            PlanOrigin::Core => object([("kind", some("core"))]),
            PlanOrigin::Plugin { plugin_id } => {
                object([("kind", some("plugin")), ("pluginId", some(plugin_id))])
            }
        };
        object([
            ("id", some(&self.id)),
            ("title", some(&self.title)),
            ("origin", Some(origin)),
            ("operations", some(&self.operations)),
            ("conflictPolicy", some(&self.conflict_policy)),
            ("requiresConfirmation", some(&self.requires_confirmation())),
        ])
    }
}
