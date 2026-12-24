//! Counterpart of `apps/desktop/src/core/scheme-server.ts` and
//! `apps/server/src/transport/fetch/create-fetch-handler.ts`: requests of the `fdash:` scheme.

use std::sync::Arc;

use fdash_application::ports::RequestMeta;
use fdash_contracts::{
    DesktopLinkClientMessageSchemeRequest, DesktopLinkCoreMessage, DesktopLinkCoreMessageSchemeHead,
};
use fdash_core_api::{CoreApi, ResponseBody, StreamResponse};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::WireText;
use futures_util::StreamExt as _;
use url::Url;

use super::app_link::AppLink;
use crate::static_files::WebApp;

/// Serves the web build. The stream routes of the API follow in step 5 of
/// `docs/progress/rust-desktop.md`; until then they are not found.
#[derive(Debug)]
pub(super) struct Scheme {
    pub(super) api: CoreApi,
    pub(super) link: Arc<AppLink>,
    pub(super) web: Option<WebApp>,
}

impl Scheme {
    /// Answers one request. Aborted when the page gives it up before the head.
    pub(super) async fn serve(self: Arc<Self>, asked: DesktopLinkClientMessageSchemeRequest) {
        // Nothing reads a body yet; dropped, it is cancelled.
        drop(asked.body.map(|stream| self.link.announced(stream)));
        let answer = self.answer(&asked).with_versions(self.api.version());
        self.send(asked.id, asked.method == "HEAD", answer).await;
    }

    fn answer(&self, asked: &DesktopLinkClientMessageSchemeRequest) -> StreamResponse {
        let text = |text: &WireText| text.to_string_lossy().into_owned();
        let (method, url) = (text(&asked.method), text(&asked.url));
        let headers = asked.headers.iter();
        let meta = RequestMeta {
            headers: headers
                .map(|(name, value)| (text(name).to_ascii_lowercase(), text(value)))
                .collect(),
            remote_address: None,
        };
        let parsed = Url::parse(&url).ok();
        let web = self.web.as_ref();
        let file = web.and_then(|web| web.respond(&method, parsed?.path(), &meta));
        file.unwrap_or_else(|| {
            let message = format!("No route {method} {url}");
            let error = DomainError::new(DomainErrorCode::NotFound, message);
            StreamResponse::error(&self.api.error_body(&error))
        })
    }

    async fn send(&self, id: u64, is_head: bool, answer: StreamResponse) {
        let body = match answer.body {
            _ if is_head => None,
            ResponseBody::Empty => None,
            body => Some((self.link.streams.open_stream(), body)),
        };
        let headers = answer.headers.iter();
        self.link.tell(&DesktopLinkCoreMessage::SchemeHead(
            DesktopLinkCoreMessageSchemeHead {
                id,
                status: answer.status.into(),
                headers: headers
                    .map(|(name, value)| (name.into(), value.into()))
                    .collect(),
                body: body.as_ref().map(|(stream, _)| stream.id().into()),
            },
        ));
        let Some((mut stream, body)) = body else {
            return;
        };
        // A write fails when the page wants no more. A stream that is dropped before its end is aborted,
        // so the page never takes a part for the whole.
        match body {
            ResponseBody::Empty => {}
            ResponseBody::Whole(bytes) => {
                if stream.write(bytes).await.is_err() {
                    return;
                }
            }
            ResponseBody::Stream(mut parts) => {
                while let Some(part) = parts.next().await {
                    let Ok(part) = part else { return };
                    if stream.write(part).await.is_err() {
                        return;
                    }
                }
            }
        }
        let _ended = stream.end().await;
    }
}
