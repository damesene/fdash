//! Counterpart of `link.onControl` in `apps/desktop/src/core/core-main.ts`: hands on what the app sends to
//! the windows and the requests it is about.

use std::collections::HashMap;
use std::sync::Arc;

use fdash_application::ports::{IncomingStream, Logger};
use fdash_contracts::DesktopLinkClientMessage;
use fdash_core_api::CoreApi;
use fdash_json::WireText;
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};
use tokio::task::{AbortHandle, JoinSet};

use super::app_link::AppLink;
use super::scheme::Scheme;
use super::window::{Heard, Window};
use crate::static_files::WebApp;

/// Everything the app has open. Dropping it ends all of it.
#[derive(Debug)]
pub(super) struct AppServer {
    api: CoreApi,
    link: Arc<AppLink>,
    logger: Arc<dyn Logger>,
    scheme: Arc<Scheme>,
    windows: HashMap<WireText, OpenWindow>,
    /// Scheme requests that the app may still give up.
    requests: HashMap<u64, AbortHandle>,
    tasks: JoinSet<()>,
}

#[derive(Debug)]
struct OpenWindow {
    heard: UnboundedSender<Heard>,
    task: AbortHandle,
}

impl AppServer {
    pub(super) fn new(
        api: CoreApi,
        link: Arc<AppLink>,
        logger: Arc<dyn Logger>,
        web: Option<WebApp>,
    ) -> Self {
        let scheme = Arc::new(Scheme {
            api: api.clone(),
            link: Arc::clone(&link),
            web,
        });
        Self {
            api,
            link,
            logger,
            scheme,
            windows: HashMap::new(),
            requests: HashMap::new(),
            tasks: JoinSet::new(),
        }
    }

    pub(super) fn arrived(&self, stream: Box<dyn IncomingStream>) {
        self.link.arrived(stream);
    }

    /// Never waits, so nothing the app does holds up the rest.
    pub(super) fn receive(&mut self, message: DesktopLinkClientMessage) {
        use DesktopLinkClientMessage as Message;
        while self.tasks.try_join_next().is_some() {}
        match message {
            Message::WindowOpen(opened) => self.open(opened.window_id),
            Message::WindowClosed(closed) => {
                if let Some(window) = self.windows.remove(&closed.window_id) {
                    window.task.abort();
                }
            }
            Message::WindowMessage(said) => self.hear(&said.window_id, Heard::Text(said.text)),
            Message::WindowStream(said) => {
                let stream = self.link.announced(said.stream);
                self.hear(&said.window_id, Heard::Stream(stream));
            }
            Message::SchemeRequest(asked) => {
                self.requests.retain(|_, request| !request.is_finished());
                let id = asked.id;
                // Here, so that it is known also when the request ends before its task begins.
                let body = asked.body.map(|stream| self.link.announced(stream));
                let serving = Arc::clone(&self.scheme).serve(asked, body);
                let task = self.tasks.spawn(serving);
                self.requests.insert(id, task);
            }
            Message::SchemeCancel(cancelled) => {
                if let Some(request) = self.requests.remove(&cancelled.id) {
                    request.abort();
                }
            }
            Message::StreamCredit(credit) => {
                self.link.streams.granted(credit.stream, credit.bytes);
            }
            Message::StreamCancel(cancelled) => self.link.streams.cancelled(cancelled.stream),
            // The start and the end are not of this server.
            Message::Start(_) | Message::Shutdown => {}
        }
    }

    fn open(&mut self, id: WireText) {
        let (heard, hearing) = unbounded_channel();
        let window = Window {
            api: self.api.clone(),
            link: Arc::clone(&self.link),
            logger: Arc::clone(&self.logger),
            id: id.clone(),
            own: heard.clone(),
        };
        let task = self.tasks.spawn(window.run(hearing));
        self.windows.insert(id, OpenWindow { heard, task });
    }

    /// A window that has closed hears nothing; a stream for it is dropped, and so cancelled.
    fn hear(&self, id: &WireText, heard: Heard) {
        if let Some(window) = self.windows.get(id) {
            drop(window.heard.send(heard));
        }
    }
}

impl Drop for AppServer {
    fn drop(&mut self) {
        self.link.streams.disconnected();
    }
}
