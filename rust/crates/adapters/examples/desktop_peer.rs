//! Stands in for the core of the desktop app in `tests/link/desktop_app.rs`: answers the app's messages over a
//! link with credit. A window gets a long and a short text for each of its own; a scheme request without a
//! body gets [`DOWNLOAD`] bytes, one with a body gets the number of its bytes.

use std::io;
use std::process::ExitCode;
use std::sync::Arc;
use std::thread;

use bytes::Bytes;
use fdash_adapters::process::{CreditedLink, UnreadLimit, connect_to_parent_with};
use fdash_application::ports::{IncomingStream, LinkClosed, LinkEvent, MessageTransport};
use fdash_contracts::{
    Contract as _, DesktopLinkClientMessage, DesktopLinkCoreMessage, DesktopLinkCoreMessageReady,
    DesktopLinkCoreMessageSchemeHead, DesktopLinkCoreMessageWindowMessage,
    DesktopLinkCoreMessageWindowStream, LINK_STREAM_WINDOW_BYTES, Wire as _,
};
use fdash_json::WireText;
use fdash_os::process::CHANNEL_FD_VARIABLE;

/// More than one stream may have unread.
const DOWNLOAD: usize = 4 << 20;

struct Peer {
    transport: Arc<dyn MessageTransport>,
    link: CreditedLink,
}

impl Peer {
    fn tell(&self, message: &DesktopLinkCoreMessage) {
        self.transport.send(message.to_json_text());
    }

    fn answer_window(&self, window_id: &WireText) -> Result<(), LinkClosed> {
        let mut stream = self.link.open_stream();
        self.tell(&DesktopLinkCoreMessage::WindowStream(
            DesktopLinkCoreMessageWindowStream {
                window_id: window_id.clone(),
                stream: stream.id().into(),
            },
        ));
        self.tell(&DesktopLinkCoreMessage::WindowMessage(
            DesktopLinkCoreMessageWindowMessage {
                window_id: window_id.clone(),
                text: "short".into(),
            },
        ));
        stream.write_blocking("ž€😀".repeat(DOWNLOAD / 9).into())?;
        stream.end_blocking()
    }

    fn answer_scheme(
        &self,
        id: u64,
        upload: Option<Box<dyn IncomingStream>>,
    ) -> Result<(), LinkClosed> {
        let content = match upload {
            None => Bytes::from(vec![7; DOWNLOAD]),
            Some(mut upload) => {
                let mut count = 0;
                while let Some(Ok(part)) = upload.next_blocking() {
                    count += part.len();
                }
                count.to_string().into()
            }
        };
        let mut stream = self.link.open_stream();
        self.tell(&DesktopLinkCoreMessage::SchemeHead(
            DesktopLinkCoreMessageSchemeHead {
                id,
                status: 200,
                headers: Vec::new(),
                body: Some(stream.id().into()),
            },
        ));
        stream.write_blocking(content)?;
        stream.end_blocking()
    }
}

#[expect(
    clippy::disallowed_methods,
    reason = "main reads the environment and answers an exit code"
)]
fn main() -> io::Result<ExitCode> {
    let channel = std::env::var(CHANNEL_FD_VARIABLE).unwrap_or_default();
    let limit = UnreadLimit::PerStream(LINK_STREAM_WINDOW_BYTES);
    let (transport, mut events) = connect_to_parent_with(&channel, limit)?;
    let transport: Arc<dyn MessageTransport> = Arc::new(transport);
    let peer = Arc::new(Peer {
        link: CreditedLink::new(Arc::clone(&transport)),
        transport,
    });
    // The test sends one upload at a time, so its stream and its request belong together.
    let mut upload = None;
    let mut request = None;
    while let Some(event) = events.blocking_recv() {
        match event {
            LinkEvent::Stream(stream) => upload = Some(peer.link.receive(stream)),
            LinkEvent::Message(message) => {
                match DesktopLinkClientMessage::parse(message)
                    .map_err(|_| io::ErrorKind::InvalidData)?
                {
                    DesktopLinkClientMessage::Start(start) => {
                        peer.tell(&DesktopLinkCoreMessage::Ready(
                            DesktopLinkCoreMessageReady {
                                version: start.version,
                            },
                        ));
                    }
                    DesktopLinkClientMessage::Shutdown => return Ok(ExitCode::SUCCESS),
                    DesktopLinkClientMessage::WindowMessage(message) => {
                        let peer = Arc::clone(&peer);
                        thread::spawn(move || peer.answer_window(&message.window_id));
                    }
                    DesktopLinkClientMessage::SchemeRequest(asked) if asked.body.is_some() => {
                        request = Some(asked.id);
                    }
                    DesktopLinkClientMessage::SchemeRequest(asked) => {
                        let peer = Arc::clone(&peer);
                        thread::spawn(move || peer.answer_scheme(asked.id, None));
                    }
                    DesktopLinkClientMessage::StreamCredit(credit) => {
                        peer.link.granted(credit.stream, credit.bytes);
                    }
                    DesktopLinkClientMessage::StreamCancel(cancel) => {
                        peer.link.cancelled(cancel.stream);
                    }
                    _ => {}
                }
            }
            LinkEvent::Disconnected | LinkEvent::Exited(_) => break,
        }
        if let (Some(id), Some(stream)) = (request, upload.take_if(|_| request.is_some())) {
            request = None;
            let peer = Arc::clone(&peer);
            thread::spawn(move || peer.answer_scheme(id, Some(stream)));
        }
    }
    peer.link.disconnected();
    // The app was to say `shutdown`.
    Ok(ExitCode::from(3))
}
