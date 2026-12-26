//! One valid request for each route.

use fdash_application::ports::{RequestMeta, UrlSigner as _, byte_source};
use fdash_application::testing::FakeUrlSigner;
use fdash_contracts::{ApiError, Contract as _, ErrorCode, RouteName};
use fdash_core_api::{
    ApiRequest, BaseRevision, ResponseBody, RouteMatch, StreamRequest, StreamResponse,
};
use fdash_json::{Json, JsonObject};

use super::fixture::{
    COMMAND, FILE, NEW_PACKAGE, OPEN_SCREEN, PLUGIN, SCREEN, STAGED_TOKEN, TestApi, json,
};

/// A valid request for the seeded core.
#[derive(Debug, Default)]
pub(crate) struct Probe {
    pub(crate) request: ApiRequest,
    /// The body of a stream route.
    bytes: Option<&'static str>,
    /// For routes that list: the member of the answer that shows nothing when it is empty or zero.
    listed: Option<&'static str>,
    /// Routes that make no access check.
    pub(crate) public: bool,
}

/// What a route made of its probe.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Verdict {
    Allowed,
    Denied,
    NothingVisible,
    Failed(ErrorCode),
}

impl Probe {
    fn params(mut self, text: &str) -> Self {
        self.request.params = Some(json(text));
        self
    }

    fn query(mut self, text: &str) -> Self {
        self.request.query = Some(json(text));
        self
    }

    fn path_query(self) -> Self {
        self.query(&format!(r#"{{"path":"{FILE}"}}"#))
    }

    fn body(mut self, text: &str) -> Self {
        self.request.body = Some(json(text));
        self
    }

    fn revision(mut self, revision: u64) -> Self {
        self.request.base_revision = Some(BaseRevision::Revision(revision));
        self
    }

    fn bytes(mut self, bytes: &'static str) -> Self {
        self.bytes = Some(bytes);
        self
    }

    fn listed(mut self, member: &'static str) -> Self {
        self.listed = Some(member);
        self
    }

    fn public(mut self) -> Self {
        self.public = true;
        self
    }

    /// Whether the route `name` answers in bytes.
    pub(crate) fn is_stream(name: RouteName) -> bool {
        let route = name.route().unwrap();
        let params = JsonObject::default();
        RouteMatch { route, params }.is_stream()
    }

    pub(crate) fn run(self, api: &TestApi, name: RouteName) -> Verdict {
        let listed = self.listed;
        let answer = if Self::is_stream(name) {
            outcome(self.stream(api, name))
        } else {
            let answer = api.call(name, self.request);
            answer.map(|answer| answer.text)
        };
        match answer {
            Ok(text) => {
                let shows_nothing = listed.is_some_and(|member| {
                    let text = text.unwrap();
                    let answer = Json::parse(str::from_utf8(&text).unwrap()).unwrap();
                    let shown = answer.as_object().and_then(|answer| answer.get(member));
                    match shown.unwrap() {
                        Json::List(items) => items.is_empty(),
                        shown => shown.as_number() == Some(0.0),
                    }
                });
                if shows_nothing {
                    Verdict::NothingVisible
                } else {
                    Verdict::Allowed
                }
            }
            Err(error) => match error.error.code {
                ErrorCode::PermissionDenied => Verdict::Denied,
                code => Verdict::Failed(code),
            },
        }
    }

    /// Serves the request as a stream route.
    pub(crate) fn stream(self, api: &TestApi, name: RouteName) -> StreamResponse {
        let part = |part: Option<Json>| match part {
            Some(Json::Object(part)) => part,
            _ => JsonObject::default(),
        };
        let route = name.route().unwrap();
        let params = part(self.request.params);
        let request = StreamRequest {
            route: RouteMatch { route, params },
            query: part(self.request.query),
            head: false,
            meta: RequestMeta::default(),
            body: self.bytes.map(byte_source),
        };
        api.core.run(api.api.stream(request))
    }
}

/// The failure a stream route answered, if it did.
pub(crate) fn outcome(response: StreamResponse) -> Result<Option<bytes::Bytes>, ApiError> {
    if response.status < 400 {
        return Ok(None);
    }
    let ResponseBody::Whole(body) = response.body else {
        panic!("a failure is an error body");
    };
    let body = Json::parse(str::from_utf8(&body).unwrap()).unwrap();
    Err(ApiError::parse(body).unwrap())
}

/// A token for the seeded file, as the `FakeUrlSigner` of the core signs it; it never expires.
fn token_query(payload: &str) -> String {
    let payload = payload.replace("FILE", FILE).replace("PLUGIN", PLUGIN);
    let token = FakeUrlSigner::default().sign(&payload);
    format!(r#"{{"token":"{token}"}}"#)
}

/// One probe per route of the contracts (A3 for the core API).
pub(crate) fn probe(name: RouteName) -> Probe {
    let probe = Probe::default();
    let job = |id: &str| format!(r#"{{"id":"job-{id}"}}"#);
    let plan = r#"{"id":"plan-seeded"}"#;
    match name {
        // The health check answers without a caller (brief 9); `me` is the caller's own identity.
        RouteName::Health | RouteName::Me => probe.public(),
        // Syntax only: nothing is read.
        RouteName::ParsePath => probe.path_query().public(),
        RouteName::GetSettings
        | RouteName::GetRestartState
        | RouteName::CancelRestart => probe,
        RouteName::UpdateSettings => probe.body(r#"{"showHidden":true}"#).revision(0),
        RouteName::GetUserData => probe.params(r#"{"key":"notes"}"#),
        RouteName::SaveUserDocument => probe
            .params(r#"{"key":"notes"}"#)
            .body(r#"{"value":["n"]}"#)
            .revision(0),
        RouteName::SaveUserDataItem => probe
            .params(r#"{"key":"sets","id":"new"}"#)
            .body(r#"{"value":{"name":"n"}}"#),
        RouteName::DeleteUserDataItem => {
            probe.params(r#"{"key":"sets","id":"kept"}"#).revision(1)
        }
        RouteName::ListRoots => probe.listed("roots"),
        RouteName::ListMountProviders => probe.query(&format!(r#"{{"source":"{FILE}"}}"#)),
        RouteName::OpenMount => probe.body(r#"{"source":{file}}"#),
        RouteName::GetRoot | RouteName::Stat | RouteName::Content => probe.path_query(),
        RouteName::ListDirectory | RouteName::ListDirectoryParts => probe.query(r#"{"path":"/media"}"#),
        RouteName::Upload => probe
            .query(r#"{"dir":"/media/out","name":"u.txt"}"#)
            .bytes("u"),
        RouteName::TransferPlan => probe.body(
            r#"{"kind":"copy","sources":[{file}],"targetDir":{out},"conflictPolicy":"ask"}"#,
        ),
        RouteName::MkdirPlan => probe.body(r#"{"parent":{out},"name":"new"}"#),
        RouteName::FoldersPlan => probe.body(r#"{"parent":{out},"folders":[["new"]]}"#),
        RouteName::RenamePlan => probe.body(r#"{"path":{file},"newName":"b.txt"}"#),
        RouteName::DeletePlan => probe.body(r#"{"paths":[{file}]}"#),
        RouteName::GetPlan | RouteName::DiscardPlan => probe.params(plan),
        RouteName::SubmitJob => probe.body(r#"{"planId":"plan-seeded"}"#),
        RouteName::CreateDraft => probe.body(r#"{"kind":"copy","sources":[{file}]}"#),
        RouteName::AddToDraft => probe.params(&job("draft")).body(r#"{"sources":[{file}]}"#),
        RouteName::PasteDraft => probe
            .params(&job("draft"))
            .body(r#"{"targetDir":{out},"conflictPolicy":"skip"}"#),
        RouteName::StartDraft => probe.params(&job("draft")).body(r#"{"targetDir":{out}}"#),
        RouteName::ListJobs => probe.listed("jobs"),
        RouteName::GetJob | RouteName::CancelJob => probe.params(&job("running")),
        RouteName::GetJobReport | RouteName::DiscardJob => probe.params(&job("finished")),
        RouteName::AnswerJob => probe
            .params(&job("running"))
            .body(r#"{"questionId":"q","resolution":"skip","applyToAll":false}"#),
        RouteName::ResumeJob => probe.params(&job("interrupted")),
        RouteName::RetryJob => probe.params(&job("failed")),
        RouteName::ClearFinishedJobs => probe.listed("removed"),
        RouteName::CreateUploadJob => probe.body(
            r#"{"targetDir":{out},"files":[{"path":["u.txt"],"size":1}],"folders":[],"conflictPolicy":"ask"}"#,
        ),
        RouteName::SendUploadFile => probe
            .params(r#"{"id":"job-upload","index":"0"}"#)
            .bytes("s"),
        RouteName::CreateDownloadJob => probe.body(&format!(
            r#"{{"sources":[{{file}}],"pluginId":"{PLUGIN}","operationId":"pack"}}"#
        )),
        RouteName::DownloadJob => probe.params(&job("download")),
        RouteName::CapabilityContent => probe.query(&token_query(
            r#"{"v":1,"p":"FILE","u":"owner","g":"PLUGIN","e":9007199254740991}"#,
        )),
        RouteName::TextLines => {
            let query = token_query(
                r#"{"v":1,"p":"FILE","u":"owner","g":"PLUGIN","e":9007199254740991,"k":"text"}"#,
            );
            probe.query(&query.replace('}', r#","encoding":"utf-8","line":"1"}"#))
        }
        RouteName::TextMatches => {
            let query = token_query(
                r#"{"v":1,"p":"FILE","u":"owner","g":"PLUGIN","e":9007199254740991,"k":"text"}"#,
            );
            probe.query(&query.replace('}', r#","encoding":"utf-8","query":"a","limit":"0"}"#))
        }
        RouteName::FileHints => {
            probe.body(r#"{"items":[{"path":{file},"probe":true,"rendition":true}],"edge":128}"#)
        }
        RouteName::RenditionContent => probe.query(&token_query(
            r#"{"v":"r2","p":"FILE","u":"owner","s":1,"m":0,"g":"PLUGIN","n":"1.0.0","r":"text","e":128,"x":9007199254740991}"#,
        )),
        RouteName::RequestRestart => probe.body(r#"{"mode":"afterJobs"}"#),
        _ => plugin_probe(name),
    }
}

fn plugin_probe(name: RouteName) -> Probe {
    let probe = Probe::default();
    let plugin = format!(r#"{{"id":"{PLUGIN}"}}"#);
    let screen = format!(r#"{{"id":"{PLUGIN}","screenId":"{SCREEN}"}}"#);
    match name {
        RouteName::ListPlugins => probe.listed("plugins"),
        RouteName::ListPluginSettings => probe.listed("items"),
        RouteName::EnablePlugin
        | RouteName::DisablePlugin
        | RouteName::RemovePlugin
        | RouteName::CancelPluginChange
        | RouteName::GetPluginSettings => probe.params(&plugin),
        RouteName::InstallPlugin => probe
            .query(&format!(r#"{{"name":"{NEW_PACKAGE}"}}"#))
            .bytes("p"),
        RouteName::ConfirmPluginInstall => {
            probe.params(&format!(r#"{{"token":"{STAGED_TOKEN}"}}"#))
        }
        RouteName::UpdatePluginSettings => probe
            .params(&plugin)
            .body(r#"{"values":{"greeting":"Hi"}}"#)
            .revision(0),
        RouteName::ListPluginRepositories => probe.listed("repositories"),
        RouteName::RefreshPluginRepository => {
            probe.params(r#"{"id":"fdash"}"#).body(r#"{"when":"now"}"#)
        }
        RouteName::DownloadPlugin => probe
            .params(r#"{"id":"fdash"}"#)
            .body(r#"{"pluginId":"tidy","version":"1.0.0"}"#),
        RouteName::InvokePluginCommand => probe
            .params(&format!(r#"{{"id":"{PLUGIN}","commandId":"{COMMAND}"}}"#))
            .body(r#"{"selection":[{file}],"layout":"dual","pointer":"fine"}"#),
        RouteName::StartPluginTask => probe
            .params(&format!(r#"{{"id":"{PLUGIN}","taskId":"scan"}}"#))
            .body(r#"{"input":{"folder":"a"}}"#),
        RouteName::OpenPluginScreen => probe
            .params(&screen)
            .body(r#"{"session":"session-new","opening":{"locale":"en"}}"#),
        RouteName::SendScreenMessages => probe.params(&screen).body(&format!(
            r#"{{"session":"{OPEN_SCREEN}","messages":[{{"n":1,"type":"repeat"}}]}}"#
        )),
        RouteName::ClosePluginScreen => probe
            .params(&screen)
            .query(&format!(r#"{{"session":"{OPEN_SCREEN}"}}"#)),
        RouteName::GetPluginData | RouteName::DeletePluginData => {
            probe.params(&plugin).query(r#"{"key":"a"}"#)
        }
        RouteName::SetPluginData => probe.params(&plugin).body(r#"{"key":"a","value":1}"#),
        RouteName::ListPluginData => probe.params(&plugin).query("{}"),
        RouteName::SubmitPluginForm => probe
            .params(&format!(r#"{{"id":"{PLUGIN}","formId":"form-1"}}"#))
            .body(r#"{"values":{}}"#),
        RouteName::ComputePluginColumn => probe
            .params(&format!(
                r#"{{"id":"{PLUGIN}","columnId":"{PLUGIN}.size"}}"#
            ))
            .body(r#"{"paths":[{file}]}"#),
        RouteName::CancelPluginForm => {
            probe.params(&format!(r#"{{"id":"{PLUGIN}","formId":"form-1"}}"#))
        }
        RouteName::PluginAsset => probe.params(&format!(
            r#"{{"id":"{PLUGIN}","version":"1.0.0","*":"ui/index.html"}}"#
        )),
        RouteName::PluginFileUrl | RouteName::PluginTextUrl => probe.params(&plugin).path_query(),
        _ => panic!("{name:?} has no probe"),
    }
}
