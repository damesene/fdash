//! The core's end of one window's channel.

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
    /// The core ended the event connection of this name, which may be a new one by now.
    Ended(WireText),
}

/// An event connection the window has not closed. Dropping it ends its session.
#[derive(Debug)]
struct OpenEvents {
    session: EventSession,
    sink: Arc<WindowEvents>,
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
                    Some(Heard::Ended(id)) => forget_ended(&id, &mut sessions),
                    None => return,
                },
                Some(_) = calls.join_next() => {}
            }
        }
    }

    async fn receive(
        &self,
        text: &WireText,
        sessions: &mut HashMap<WireText, OpenEvents>,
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
                if let Some(open) = sessions.get(&sent.id) {
                    open.session.receive(sent.text.as_str());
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

    async fn open_events(&self, id: WireText, sessions: &mut HashMap<WireText, OpenEvents>) {
        let sink = Arc::new(WindowEvents {
            link: Arc::clone(&self.link),
            window_id: self.id.clone(),
            id: id.clone(),
            has_ended: AtomicBool::new(false),
            window: self.own.clone(),
        });
        let caller = self.api.identify(&RequestMeta::default()).await;
        // The page may open the name again before `Heard::Ended` of the last connection arrives here.
        forget_ended(&id, sessions);
        let (Ok(caller), false) = (caller, sessions.contains_key(&id)) else {
            sink.tell_closed("Not identified");
            return;
        };
        let (window, connection) = (self.id.to_string_lossy(), id.to_string_lossy());
        let client_id = format!("desktop-{window}-{connection}");
        let session = self
            .api
            .open_events(&caller, client_id, Arc::clone(&sink) as _);
        sessions.insert(id, OpenEvents { session, sink });
    }
}

/// Drops the event connection `id` if the core has ended it, and leaves one that is open.
fn forget_ended(id: &WireText, sessions: &mut HashMap<WireText, OpenEvents>) {
    let open = sessions.get(id);
    if open.is_some_and(|open| open.sink.has_ended.load(Ordering::Acquire)) {
        drop(sessions.remove(id));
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
        device: asked
            .device
            .map(|device| device.to_string_lossy().into_owned()),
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
        if self.has_ended.load(Ordering::Acquire) {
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
        // Before the page hears of it, for it may open the name again at once.
        if !self.has_ended.swap(true, Ordering::AcqRel) {
            self.tell_closed(reason);
            // The window may have closed meanwhile.
            drop(self.window.send(Heard::Ended(self.id.clone())));
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;
    use std::time::Duration;

    use fdash_application::ports::{IdentityProvider, MessageTransport, OutgoingStream};
    use fdash_application::testing::{
        FakeIdentityProvider, FixedAccessPolicy, HeldIdentityProvider, TestCore,
    };
    use fdash_application::use_cases::UseCases;
    use fdash_contracts::{DesktopLinkCoreMessage, ErrorBody, ErrorCode};
    use fdash_core_api::{CoreApiParts, EventListener, EventSource, EventSubscription};
    use fdash_json::Json;
    use tokio::runtime::Handle;
    use tokio::sync::mpsc::unbounded_channel;
    use tokio::time::timeout;

    use super::*;

    const OPEN: &str = r#"{"type":"events.open","id":"e1"}"#;
    const HELLO: &str = r#"{"type":"events.send","id":"e1","text":"{\"type\":\"hello\",\"apiVersion\":\"1.0.0\"}"}"#;
    const BROKEN: &str = r#"{"type":"events.send","id":"e1","text":"not json"}"#;
    const INVALID: &str = r#"{"type":"events.closed","id":"e1","reason":"Invalid message"}"#;
    const REFUSED: &str = r#"{"type":"events.closed","id":"e1","reason":"Not identified"}"#;

    /// The app's end of the link with the page of one window. The page answers the end of a connection
    /// with `answers` before the core does anything else.
    #[derive(Debug)]
    struct Page {
        said: UnboundedSender<String>,
        window: UnboundedSender<Heard>,
        answers: Mutex<Vec<&'static str>>,
    }

    impl MessageTransport for Page {
        fn send(&self, message: String) -> bool {
            let message = DesktopLinkCoreMessage::parse(Json::parse(&message).unwrap()).unwrap();
            let DesktopLinkCoreMessage::WindowMessage(message) = message else {
                panic!("no text of a window but {message:?}");
            };
            let text = message.text.into_string().unwrap();
            if text.starts_with(r#"{"type":"events.closed""#) {
                for answer in self.answers.lock().unwrap().drain(..) {
                    self.window.send(Heard::Text(answer.into())).unwrap();
                }
            }
            self.said.send(text).is_ok()
        }

        fn wait_until_sent(&self) -> bool {
            true
        }

        fn open_stream(&self) -> Box<dyn OutgoingStream> {
            panic!("No text is that long")
        }

        fn close(&self) {}
    }

    #[derive(Debug)]
    struct NoEvents;

    impl EventSource for NoEvents {
        fn subscribe(&self, _: EventListener) -> EventSubscription {
            Box::new(())
        }
    }

    struct TestWindow {
        heard: UnboundedSender<Heard>,
        said: UnboundedReceiver<String>,
    }

    impl TestWindow {
        /// A window that finds `texts` waiting when it begins.
        fn start(
            identity: Arc<dyn IdentityProvider>,
            texts: &[&str],
            answers: &[&'static str],
        ) -> Self {
            let core = TestCore::new(FixedAccessPolicy::allow());
            let deps = core.deps();
            let api = CoreApi::new(CoreApiParts {
                identity,
                logger: core.logger.clone(),
                clock: core.clock.clone(),
                tasks: Arc::new(core.tasks.clone()),
                events: Arc::new(NoEvents),
                mounts: deps.resolver.clone(),
                user_data: &[],
                modules: Vec::new(),
                max_upload_bytes: 1024,
                version: "1.2.3".into(),
                start_id: "start-1".into(),
                os_paths: Vec::new(),
                validate_responses: true,
                use_cases: UseCases::new(deps),
            });
            let (heard, hearing) = unbounded_channel();
            let (said, texts_said) = unbounded_channel();
            let page = Page {
                said,
                window: heard.clone(),
                answers: Mutex::new(answers.to_vec()),
            };
            let window = Window {
                api,
                link: Arc::new(AppLink::new(Arc::new(page), Handle::current())),
                logger: core.logger.clone(),
                id: "1".into(),
                own: heard.clone(),
            };
            let started = Self {
                heard,
                said: texts_said,
            };
            for text in texts {
                started.hear(text);
            }
            tokio::spawn(window.run(hearing));
            started
        }

        fn hear(&self, text: &str) {
            self.heard.send(Heard::Text(text.into())).unwrap();
        }

        async fn said(&mut self) -> String {
            let said = timeout(Duration::from_secs(20), self.said.recv()).await;
            said.expect("a text in time").unwrap()
        }

        async fn welcomed(&mut self) {
            let said = self.said().await;
            let welcome = r#"{"type":"events.message","id":"e1","text":"{\"type\":\"welcome\""#;
            assert!(said.starts_with(welcome), "{said}");
        }
    }

    fn known() -> Arc<dyn IdentityProvider> {
        Arc::new(FakeIdentityProvider::default())
    }

    #[tokio::test]
    async fn what_follows_the_opening_waits_for_a_slow_identity() {
        for is_broken in [false, true] {
            let identity = Arc::new(HeldIdentityProvider::default());
            let next = if is_broken { BROKEN } else { HELLO };
            let mut window = TestWindow::start(Arc::clone(&identity) as _, &[OPEN, next], &[]);
            identity.asked().await;
            assert!(window.said.try_recv().is_err(), "nothing is judged yet");
            identity.answer();
            if is_broken {
                assert_eq!(window.said().await, INVALID);
            } else {
                window.welcomed().await;
            }
        }
    }

    #[tokio::test]
    async fn a_name_can_be_opened_again_the_moment_the_page_hears_of_its_end() {
        let texts = [OPEN, HELLO, BROKEN];
        let mut window = TestWindow::start(known(), &texts, &[OPEN, HELLO]);
        window.welcomed().await;
        assert_eq!(window.said().await, INVALID);
        window.welcomed().await;
        // The late news of the first end has not ended the second connection.
        window.hear(BROKEN);
        assert_eq!(window.said().await, INVALID);
    }

    #[tokio::test]
    async fn a_name_can_be_opened_again_before_the_page_hears_of_its_end() {
        let mut window = TestWindow::start(known(), &[OPEN, BROKEN, OPEN, HELLO], &[]);
        assert_eq!(window.said().await, INVALID);
        window.welcomed().await;
    }

    #[tokio::test]
    async fn a_name_that_is_open_is_not_opened_twice() {
        let mut window = TestWindow::start(known(), &[OPEN, OPEN, HELLO], &[]);
        assert_eq!(window.said().await, REFUSED);
        window.welcomed().await;
    }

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
