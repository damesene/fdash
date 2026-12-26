//! The methods of the plugin runtime interface (ADR-0023) as types, checked with the generated schemas.

use fdash_contracts::plugin_runtime::{
    self as runtime, FilesListDirParams, FilesReadParams, FilesStatParams, GUEST_METHODS,
    HOST_METHODS, HttpFetchParams, JobAskParams, JobProgressParams, KvDeleteParams, KvGetParams,
    KvListParams, KvSetParams, LogWriteParams, OutputsBeginParams, OutputsMkdirParams,
    ScreenNextParams, ScreenUpdateParams, SettingsGetParams, SourceReadParams,
};
use fdash_contracts::{Contract as _, RuntimeMethod, Wire};
use fdash_json::Json;

/// Why a call of the plugin is refused before anybody sees it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum BadCall {
    UnknownMethod,
    /// A request to a notification method or the other way round.
    WrongKind,
    InvalidParams,
}

macro_rules! host_calls {
    ($($method:literal => $name:ident($params:ident),)+) => {
        /// A host import that plugin code called, with its checked parameters.
        #[derive(Debug, Clone, PartialEq)]
        pub enum HostCall {
            $($name($params),)+
        }

        impl HostCall {
            pub fn method(&self) -> &'static str {
                match self {
                    $(Self::$name(_) => $method,)+
                }
            }

            fn read(method: &str, params: Json) -> Result<Self, BadCall> {
                match method {
                    $($method => $params::parse(params)
                        .map(Self::$name)
                        .map_err(|_| BadCall::InvalidParams),)+
                    _ => Err(BadCall::UnknownMethod),
                }
            }
        }
    };
}

host_calls! {
    "log.write" => LogWrite(LogWriteParams),
    "kv.get" => KvGet(KvGetParams),
    "kv.set" => KvSet(KvSetParams),
    "kv.delete" => KvDelete(KvDeleteParams),
    "kv.list" => KvList(KvListParams),
    "settings.get" => SettingsGet(SettingsGetParams),
    "source.read" => SourceRead(SourceReadParams),
    "files.stat" => FilesStat(FilesStatParams),
    "files.listDir" => FilesListDir(FilesListDirParams),
    "files.read" => FilesRead(FilesReadParams),
    "outputs.mkdir" => OutputsMkdir(OutputsMkdirParams),
    "outputs.begin" => OutputsBegin(OutputsBeginParams),
    "job.progress" => JobProgress(JobProgressParams),
    "job.ask" => JobAsk(JobAskParams),
    "http.fetch" => HttpFetch(HttpFetchParams),
    "screen.next" => ScreenNext(ScreenNextParams),
    "screen.update" => ScreenUpdate(ScreenUpdateParams),
}

impl HostCall {
    /// Reads a request (`wants_answer`) or a notification.
    pub(super) fn parse(method: &str, params: Json, wants_answer: bool) -> Result<Self, BadCall> {
        let known = find(HOST_METHODS, method).ok_or(BadCall::UnknownMethod)?;
        if known.result.is_some() != wants_answer {
            return Err(BadCall::WrongKind);
        }
        Self::read(method, params)
    }

    /// The guest call it acts for; a log line belongs to none.
    pub fn acts_for(&self) -> Option<u64> {
        Some(match self {
            Self::LogWrite(_) => return None,
            Self::KvGet(params) => params.call,
            Self::KvSet(params) => params.call,
            Self::KvDelete(params) => params.call,
            Self::KvList(params) => params.call,
            Self::SettingsGet(params) => params.call,
            Self::SourceRead(params) => params.call,
            Self::FilesStat(params) => params.call,
            Self::FilesListDir(params) => params.call,
            Self::FilesRead(params) => params.call,
            Self::OutputsMkdir(params) => params.call,
            Self::OutputsBegin(params) => params.call,
            Self::JobProgress(params) => params.call,
            Self::JobAsk(params) => params.call,
            Self::HttpFetch(params) => params.call,
            Self::ScreenNext(params) => params.call,
            Self::ScreenUpdate(params) => params.call,
        })
    }
}

/// The parameters of a guest export that the core calls, and what it answers.
pub trait GuestMethod: Wire {
    const METHOD: &'static str;
    type Answer: Wire + Send;
}

macro_rules! guest_methods {
    ($($method:literal => $params:ident -> $answer:ident,)+) => {
        $(impl GuestMethod for runtime::$params {
            const METHOD: &'static str = $method;
            type Answer = runtime::$answer;
        })+
    };
}

guest_methods! {
    "lifecycle.hello" => LifecycleHelloParams -> LifecycleHelloResult,
    "lifecycle.activate" => LifecycleActivateParams -> LifecycleActivateResult,
    "lifecycle.deactivate" => LifecycleDeactivateParams -> LifecycleDeactivateResult,
    "commands.invoke" => CommandsInvokeParams -> CommandsInvokeResult,
    "columns.compute" => ColumnsComputeParams -> ColumnsComputeResult,
    "tasks.run" => TasksRunParams -> TasksRunResult,
    "vfs.open" => VfsOpenParams -> VfsOpenResult,
    "vfs.stat" => VfsStatParams -> VfsStatResult,
    "vfs.listDir" => VfsListDirParams -> VfsListDirResult,
    "vfs.read" => VfsReadParams -> VfsReadResult,
    "vfs.close" => VfsCloseParams -> VfsCloseResult,
    "operations.run" => OperationsRunParams -> OperationsRunResult,
    "renditions.render" => RenditionsRenderParams -> RenditionsRenderResult,
    "screens.run" => ScreensRunParams -> ScreensRunResult,
}

/// Reads the answer to a guest export; `None` when it does not have the form of the interface.
pub(super) fn read_answer<M: GuestMethod>(answer: Json) -> Option<M::Answer> {
    let schema = find(GUEST_METHODS, M::METHOD)?.result?;
    fdash_contracts::parse_with(schema, answer).ok()
}

fn find(methods: &'static [RuntimeMethod], name: &str) -> Option<&'static RuntimeMethod> {
    methods.iter().find(|method| method.name == name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_host_import_of_the_interface_can_be_read() {
        for method in HOST_METHODS {
            let read = HostCall::read(method.name, Json::Null);
            assert_eq!(read, Err(BadCall::InvalidParams), "{}", method.name);
        }
    }

    #[test]
    fn every_guest_export_the_core_calls_answers() {
        fn answers<M: GuestMethod>() {
            let method = find(GUEST_METHODS, M::METHOD);
            assert!(method.is_some_and(|method| method.result.is_some()));
        }
        answers::<runtime::LifecycleHelloParams>();
        answers::<runtime::LifecycleActivateParams>();
        answers::<runtime::LifecycleDeactivateParams>();
        answers::<runtime::CommandsInvokeParams>();
        answers::<runtime::ColumnsComputeParams>();
        answers::<runtime::TasksRunParams>();
        answers::<runtime::VfsOpenParams>();
        answers::<runtime::VfsStatParams>();
        answers::<runtime::VfsListDirParams>();
        answers::<runtime::VfsReadParams>();
        answers::<runtime::VfsCloseParams>();
        answers::<runtime::OperationsRunParams>();
        answers::<runtime::RenditionsRenderParams>();
        answers::<runtime::ScreensRunParams>();
    }
}
