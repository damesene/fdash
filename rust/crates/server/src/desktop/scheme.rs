//! Counterpart of `apps/desktop/src/core/scheme-server.ts` and
//! `apps/server/src/transport/fetch/create-fetch-handler.ts`: requests of the `fdash:` scheme.

use std::sync::Arc;

use fdash_application::ports::{ByteSource, IncomingStream, RequestMeta};
use fdash_contracts::{
    CSRF_HEADER, CSRF_HEADER_VALUE, DesktopLinkClientMessageSchemeRequest, DesktopLinkCoreMessage,
    DesktopLinkCoreMessageSchemeHead, decode_query,
};
use fdash_core_api::{
    CoreApi, ResponseBody, RouteMatch, StreamRequest, StreamResponse, match_route,
};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::WireText;
use futures_util::{StreamExt as _, stream};
use url::Url;

use super::app_link::{Announced, AppLink};
use crate::http::CAPABILITY_PATH;
use crate::static_files::WebApp;

/// The origin of the app's own page.
const APP_ORIGIN: &str = "fdash://app";

/// Serves what has to be a URL: the stream routes of the API (file content, renditions, plugin page files,
/// downloads, uploads) and the web build. JSON routes come over the windows' channels only.
#[derive(Debug)]
pub(super) struct Scheme {
    pub(super) api: CoreApi,
    pub(super) link: Arc<AppLink>,
    pub(super) web: Option<WebApp>,
}

impl Scheme {
    /// Answers one request with its `body`. Aborted when the page gives it up.
    pub(super) async fn serve(
        self: Arc<Self>,
        asked: DesktopLinkClientMessageSchemeRequest,
        body: Option<Announced>,
    ) {
        let is_head = asked.method == "HEAD";
        let answer = self.answer(&asked, body.map(byte_source)).await;
        let answer = answer.unwrap_or_else(|error| self.refuse(&error));
        let answer = answer.with_versions(self.api.version());
        self.send(asked.id, is_head, answer).await;
    }

    fn refuse(&self, error: &DomainError) -> StreamResponse {
        StreamResponse::error(&self.api.error_body(error))
    }

    async fn answer(
        &self,
        asked: &DesktopLinkClientMessageSchemeRequest,
        body: Option<ByteSource>,
    ) -> Result<StreamResponse, DomainError> {
        let text = |text: &WireText| text.to_string_lossy().into_owned();
        let (method, url) = (text(&asked.method), text(&asked.url));
        let no_route = || {
            let message = format!("No route {method} {url}");
            DomainError::new(DomainErrorCode::NotFound, message)
        };
        let headers = asked.headers.iter();
        let meta = RequestMeta {
            headers: headers
                .map(|(name, value)| (text(name).to_ascii_lowercase(), text(value)))
                .collect(),
            remote_address: None,
        };
        let parsed = Url::parse(&url).map_err(|_| no_route())?;
        let path = parsed.path();
        // A path with a broken escape names no route either.
        let route = match_route(&method, path).ok().flatten();
        if let Some(route) = route.filter(RouteMatch::is_stream) {
            let is_read = matches!(method.as_str(), "GET" | "HEAD");
            if !is_read {
                check_change(&meta)?;
            }
            let query = decode_query(parsed.query().unwrap_or_default()).ok_or_else(|| {
                let message = "Malformed query string";
                DomainError::new(DomainErrorCode::ValidationError, message)
            })?;
            let head = method == "HEAD";
            let request = StreamRequest {
                route,
                query,
                head,
                meta,
                body,
            };
            return Ok(self.api.stream(request).await);
        }
        if method == "OPTIONS" && path == CAPABILITY_PATH {
            return Ok(StreamResponse::capability_preflight());
        }
        let web = self.web.as_ref();
        let file = web.and_then(|web| web.respond(&method, path, &meta));
        file.ok_or_else(no_route)
    }

    async fn send(&self, id: u64, is_head: bool, answer: StreamResponse) {
        let body = match answer.body {
            _ if is_head => None,
            ResponseBody::Empty => None,
            ResponseBody::Whole(bytes) => Some(stream::iter([Ok(bytes)]).boxed()),
            ResponseBody::Stream(parts) => Some(parts),
        };
        let body = body.map(|parts| (self.link.streams.open_stream(), parts));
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
        let Some((mut stream, mut parts)) = body else {
            return;
        };
        // A stream that is dropped before its end is aborted, so the page never takes a part for the
        // whole. Dropping `parts` ends the work behind them (a download's job), which may be long
        // before the next bytes come.
        let unwanted = self.link.streams.unwanted(stream.id());
        tokio::pin!(unwanted);
        loop {
            let part = tokio::select! {
                part = parts.next() => part,
                () = &mut unwanted => return,
            };
            match part {
                Some(Ok(part)) => {
                    if stream.write(part).await.is_err() {
                        return;
                    }
                }
                Some(Err(_)) => return,
                None => break,
            }
        }
        let _ended = stream.end().await;
    }
}

/// Counterpart of `apps/server/src/transport/fetch/app-request-guard.ts`: a changing request needs the CSRF
/// header, and an `Origin` must be the app's own. That of a plugin page is opaque (`null`). It is compared as
/// text, since the URL of a scheme like this has no origin.
fn check_change(request: &RequestMeta) -> Result<(), DomainError> {
    let denied = |message: &str| DomainError::new(DomainErrorCode::PermissionDenied, message);
    if !request.values(CSRF_HEADER).eq([CSRF_HEADER_VALUE]) {
        return Err(denied(&format!("Missing {CSRF_HEADER} header")));
    }
    match request.values("origin").find(|given| *given != APP_ORIGIN) {
        Some(origin) => Err(denied("Origin does not match this app")
            .with_details([("origin", origin.into()), ("expected", APP_ORIGIN.into())])),
        None => Ok(()),
    }
}

/// The body of a request. It fails when the page goes away before its end.
fn byte_source(announced: Announced) -> ByteSource {
    enum Body {
        Announced(Announced),
        Came(Box<dyn IncomingStream>),
        Ended,
    }
    let ended_early = || {
        let message = "The request ended early";
        DomainError::new(DomainErrorCode::IoError, message)
    };
    let parts = stream::unfold(Body::Announced(announced), move |body| async move {
        let came = match body {
            Body::Announced(announced) => announced.await.ok(),
            Body::Came(stream) => Some(stream),
            Body::Ended => return None,
        };
        let Some(mut stream) = came else {
            return Some((Err(ended_early()), Body::Ended));
        };
        match stream.next().await? {
            Ok(part) => Some((Ok(part), Body::Came(stream))),
            Err(_) => Some((Err(ended_early()), Body::Ended)),
        }
    });
    parts.boxed()
}
