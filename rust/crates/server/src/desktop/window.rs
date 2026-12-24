//! Counterpart of `apps/desktop/src/core/window-server.ts`: the core's end of one window's channel.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use fdash_application::ports::{Logger, RequestMeta};
use fdash_contracts::{
    API_VERSION, ApiError, Contract as _, DesktopClientMessage, DesktopClientMessageCall,
    DesktopCoreMessage, DesktopCoreMessageEventsClosed, DesktopCoreMessageEventsMessage,
    DesktopVersions, LARGE_BODY_LIMIT_BYTES, LINK_TEXT_MAX_LENGTH, RouteName, Wire as _,
};
use fdash_core_api::{ApiRequest, BaseRevision, CoreApi, EventSession, EventSink, RouteMatch};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::{Json, JsonObject, Record, WireText};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use tokio::task::JoinSet;

use super::app_link::{Announced, AppLink};

/// The longest text of a window that is gathered: the largest body a route takes and what is around it.
const MAX_TEXT_BYTES: u64 = LARGE_BODY_LIMIT_BYTES + LINK_TEXT_MAX_LENGTH;

/// What a window's task hears, in order.
#[derive(Debug)]
pub(super) enum Heard {
    Text(WireText),
    /// A long text.
    Stream(Announced),
    /// The core ended this event connection.
    Ended(WireText),
}

/// Serves JSON routes by name through the core API, and event connections that speak the WebSocket
/// protocol, all as JSON text. Only the app's own windows have a channel, and the identity provider of a
/// single user needs no header (principle 12), so a request says nothing about its caller.
#[derive(Debug)]
pub(super) struct Window {
    pub(super) api: CoreApi,
    pub(super) link: Arc<AppLink>,
    pub(super) logger: Arc<dyn Logger>,
    pub(super) id: WireText,
    /// To its own task.
    pub(super) own: UnboundedSender<Heard>,
}

impl Window {
    /// Runs until the window closes, which aborts it. Its event connections and requests end with it; a
    /// change that has begun does not.
    pub(super) async fn run(self, mut heard: UnboundedReceiver<Heard>) {
        let mut sessions = HashMap::new();
        let mut calls = JoinSet::new();
        loop {
            tokio::select! {
                heard = heard.recv() => match heard {
                    Some(Heard::Text(text)) => self.receive(&text, &mut sessions, &mut calls).await,
                    // Later texts wait for it.
                    Some(Heard::Stream(stream)) => match whole_text(stream, MAX_TEXT_BYTES).await {
                        Some(LongText::Whole(text)) => {
                            self.receive(&text, &mut sessions, &mut calls).await;
                        }
                        Some(LongText::TooLong(beginning)) => self.refuse_long(&beginning),
                        None => {}
                    },
                    Some(Heard::Ended(id)) => drop(sessions.remove(&id)),
                    None => return,
                },
                Some(_) = calls.join_next() => {}
            }
        }
    }

    async fn receive(
        &self,
        text: &WireText,
        sessions: &mut HashMap<WireText, EventSession>,
        calls: &mut JoinSet<()>,
    ) {
        let json = text.as_str().and_then(|text| Json::parse(text).ok());
        let message = json.and_then(|json| DesktopClientMessage::parse(json).ok());
        match message {
            Some(DesktopClientMessage::Call(call)) => {
                let (api, link) = (self.api.clone(), Arc::clone(&self.link));
                let window = self.id.clone();
                calls.spawn(async move {
                    let reply = reply_to(&api, call).await;
                    link.say(&window, reply);
                });
            }
            Some(DesktopClientMessage::EventsOpen(open)) => {
                self.open_events(open.id, sessions).await;
            }
            Some(DesktopClientMessage::EventsSend(sent)) => {
                if let Some(session) = sessions.get(&sent.id) {
                    session.receive(sent.text.as_str());
                }
            }
            Some(DesktopClientMessage::EventsClose(closed)) => {
                drop(sessions.remove(&closed.id));
            }
            None => {
                let window = [("windowId", self.id.clone().into())];
                let message = "Invalid message on a window channel";
                self.logger.warn(message, window);
            }
        }
    }

    /// Answers the call that `beginning` begins, or the page would wait for ever.
    fn refuse_long(&self, beginning: &[u8]) {
        if let Some(id) = id_of_call(beginning) {
            let message = "Malformed request";
            let error = DomainError::new(DomainErrorCode::ValidationError, message);
            let error = self.api.error_body(&error);
            let reply = reply_text(id, Err(&error), self.api.version());
            self.link.say(&self.id, reply);
        }
        let window = [("windowId", self.id.clone().into())];
        let message = "A message on a window channel is too long";
        self.logger.warn(message, window);
    }

    async fn open_events(&self, id: WireText, sessions: &mut HashMap<WireText, EventSession>) {
        let sink = Arc::new(WindowEvents {
            link: Arc::clone(&self.link),
            window_id: self.id.clone(),
            id: id.clone(),
            has_ended: AtomicBool::new(false),
            window: self.own.clone(),
        });
        let caller = self.api.identify(&RequestMeta::default()).await;
        let (Ok(caller), false) = (caller, sessions.contains_key(&id)) else {
            sink.tell_closed("Not identified");
            return;
        };
        let (window, connection) = (self.id.to_string_lossy(), id.to_string_lossy());
        let client_id = format!("desktop-{window}-{connection}");
        let session = self.api.open_events(&caller, client_id, sink);
        sessions.insert(id, session);
    }
}

enum LongText {
    Whole(WireText),
    /// What came until then. The rest is not read.
    TooLong(Vec<u8>),
}

/// The text of a stream; nothing when the link or the stream has failed.
async fn whole_text(stream: Announced, limit: u64) -> Option<LongText> {
    let mut stream = stream.await.ok()?;
    let mut bytes = Vec::new();
    while let Some(part) = stream.next().await {
        let part = part.ok()?;
        let length = u64::try_from(bytes.len() + part.len());
        if !length.is_ok_and(|length| length <= limit) {
            return Some(LongText::TooLong(bytes));
        }
        bytes.extend_from_slice(&part);
    }
    let text = String::from_utf8(bytes).ok()?;
    Some(LongText::Whole(text.into()))
}

/// The id of the call whose text begins so, as the page's `JSON.stringify` writes it.
fn id_of_call(beginning: &[u8]) -> Option<u64> {
    let rest = beginning.strip_prefix(br#"{"type":"call","id":"#)?;
    let digits = rest.split(|byte| !byte.is_ascii_digit()).next()?;
    str::from_utf8(digits).ok()?.parse().ok()
}

/// Serves one route and answers the text of the `reply`.
async fn reply_to(api: &CoreApi, call: DesktopClientMessageCall) -> String {
    let route = call.route.as_str().and_then(RouteName::from_text);
    let route = route.filter(|name| name.route().is_some_and(|route| !is_stream(route)));
    let Some(route) = route else {
        let message = format!("No route {}", call.route.to_string_lossy());
        let error = api.error_body(&DomainError::new(DomainErrorCode::NotFound, message));
        return reply_text(call.id, Err(&error), api.version());
    };
    let asked = call.request;
    let request = ApiRequest {
        params: asked.params.map(texts),
        query: asked.query.map(texts),
        body: asked.body,
        base_revision: asked.base_revision.map(BaseRevision::Revision),
        idempotency_key: asked
            .idempotency_key
            .map(|key| key.to_string_lossy().into_owned()),
    };
    let answer = api.call(route, request, &RequestMeta::default()).await;
    let answered = answer.map(|answer| answer.text);
    let answered = answered.as_ref().map(Option::as_deref);
    reply_text(call.id, answered, api.version())
}

fn is_stream(route: &'static fdash_contracts::Route) -> bool {
    let params = JsonObject::default();
    RouteMatch { route, params }.is_stream()
}

fn texts(texts: Record<WireText>) -> Json {
    let texts = texts.into_iter().map(|(name, text)| (name, text.into()));
    Json::Object(texts.collect())
}

/// The `reply` of `DesktopCoreMessage`, by hand: the core API answers with a text already, and reading a
/// long listing again only to write it once more would double the work.
fn reply_text(id: u64, answered: Result<Option<&[u8]>, &ApiError>, build: &str) -> String {
    let outcome = match answered {
        Ok(None) => r#"{"ok":true,"value":null}"#.to_owned(),
        Ok(Some(value)) => format!(
            r#"{{"ok":true,"value":{}}}"#,
            String::from_utf8_lossy(value)
        ),
        Err(error) => format!(r#"{{"ok":false,"error":{}}}"#, error.to_json_text()),
    };
    let versions = DesktopVersions {
        api_version: API_VERSION.into(),
        build: build.into(),
    };
    let versions = versions.to_json_text();
    format!(r#"{{"type":"reply","id":{id},"outcome":{outcome},"versions":{versions}}}"#)
}

/// Sends the events of one connection to its window.
#[derive(Debug)]
struct WindowEvents {
    link: Arc<AppLink>,
    window_id: WireText,
    /// The connection.
    id: WireText,
    has_ended: AtomicBool,
    window: UnboundedSender<Heard>,
}

impl WindowEvents {
    fn say(&self, message: &DesktopCoreMessage) {
        self.link.say(&self.window_id, message.to_json_text());
    }

    fn tell_closed(&self, reason: &str) {
        self.say(&DesktopCoreMessage::EventsClosed(
            DesktopCoreMessageEventsClosed {
                id: self.id.clone(),
                reason: reason.into(),
            },
        ));
    }
}

impl EventSink for WindowEvents {
    fn send(&self, message: String) {
        if self.has_ended.load(Ordering::Relaxed) {
            return;
        }
        if self.link.is_behind() {
            self.close("Too far behind");
            return;
        }
        self.say(&DesktopCoreMessage::EventsMessage(
            DesktopCoreMessageEventsMessage {
                id: self.id.clone(),
                text: message.into(),
            },
        ));
    }

    fn close(&self, reason: &'static str) {
        if !self.has_ended.swap(true, Ordering::Relaxed) {
            self.tell_closed(reason);
            // The window may have closed meanwhile.
            drop(self.window.send(Heard::Ended(self.id.clone())));
        }
    }
}

#[cfg(test)]
mod tests {
    use fdash_contracts::{ErrorBody, ErrorCode};
    use fdash_json::Json;

    use super::*;

    #[test]
    fn a_reply_is_one_of_the_contract() {
        let error = ErrorBody {
            code: ErrorCode::NotFound,
            message: "No \"x\"".into(),
            details: None,
        };
        let refused = ApiError { error };
        let answers = [
            (Ok(None), r#"{"ok":true,"value":null}"#),
            (Ok(Some(b"[1]".as_slice())), r#"{"ok":true,"value":[1]}"#),
            (
                Err(&refused),
                r#"{"ok":false,"error":{"error":{"code":"NOT_FOUND","message":"No \"x\""}}}"#,
            ),
        ];
        for (answer, outcome) in answers {
            let text = reply_text(7, answer, "1.2.3");
            let expected = format!(
                r#"{{"type":"reply","id":7,"outcome":{outcome},"versions":{{"apiVersion":"{API_VERSION}","build":"1.2.3"}}}}"#
            );
            assert_eq!(text, expected);
            let read = DesktopCoreMessage::parse(Json::parse(&text).unwrap());
            assert!(read.is_ok(), "{read:?}");
        }
    }
}
