//! No counterpart: a client on a plain TCP connection, so a test sends and sees exactly what is on the
//! wire. The Node tests use the client of Fastify.

use std::fmt::Write as _;
use std::net::SocketAddr;
use std::time::Duration;

use fdash_json::Json;
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
use tokio::net::TcpStream;
use tokio::time::timeout;

/// Long enough for a loaded machine; no test waits for it when it passes.
pub(crate) const PATIENCE: Duration = Duration::from_secs(20);

#[derive(Debug)]
pub(crate) struct Connection {
    stream: TcpStream,
    received: Vec<u8>,
}

#[derive(Debug)]
pub(crate) struct Answer {
    pub(crate) status: u16,
    headers: Vec<(String, String)>,
    pub(crate) body: Vec<u8>,
}

impl Answer {
    pub(crate) fn header(&self, name: &str) -> Option<&str> {
        let found = self.headers.iter().find(|(header, _)| header == name);
        found.map(|(_, value)| value.as_str())
    }

    pub(crate) fn text(&self) -> &str {
        str::from_utf8(&self.body).unwrap()
    }

    /// The code of an error body.
    pub(crate) fn code(&self) -> String {
        let body = Json::parse(self.text()).unwrap();
        let error = body.as_object().and_then(|body| body.get("error"));
        let code = error.and_then(Json::as_object).unwrap().get("code");
        code.and_then(Json::as_text)
            .unwrap()
            .to_string_lossy()
            .into_owned()
    }
}

/// The text of a request without a body, or with one whose headers are given.
pub(crate) fn request(method: &str, target: &str, headers: &[(&str, &str)], body: &str) -> String {
    let mut text = format!("{method} {target} HTTP/1.1\r\nhost: files.local\r\n");
    for (name, value) in headers {
        write!(text, "{name}: {value}\r\n").unwrap();
    }
    if !body.is_empty() {
        write!(text, "content-length: {}\r\n", body.len()).unwrap();
    }
    text + "\r\n" + body
}

impl Connection {
    pub(crate) async fn open(address: SocketAddr) -> Self {
        let stream = TcpStream::connect(address).await.unwrap();
        let received = Vec::new();
        Self { stream, received }
    }

    pub(crate) async fn write(&mut self, bytes: &[u8]) {
        self.stream.write_all(bytes).await.unwrap();
    }

    /// Writes while the server takes it; false when it closed the connection.
    pub(crate) async fn try_write(&mut self, bytes: &[u8]) -> bool {
        let written = timeout(PATIENCE, self.stream.write_all(bytes)).await;
        written.expect("a write in time").is_ok()
    }

    /// Reads more bytes; false at the end of the connection.
    pub(crate) async fn read_more(&mut self) -> bool {
        let read = self.stream.read_buf(&mut self.received);
        let read = timeout(PATIENCE, read).await.expect("bytes in time");
        read.is_ok_and(|count| count > 0)
    }

    /// Takes the next `count` bytes; nothing when the connection ends before.
    pub(crate) async fn take(&mut self, count: usize) -> Option<Vec<u8>> {
        while self.received.len() < count {
            if !self.read_more().await {
                return None;
            }
        }
        let rest = self.received.split_off(count);
        Some(std::mem::replace(&mut self.received, rest))
    }

    /// The head of the next answer.
    pub(crate) async fn head(&mut self) -> Answer {
        let end = loop {
            let mut windows = self.received.windows(4);
            if let Some(end) = windows.position(|window| window == b"\r\n\r\n") {
                break end + 4;
            }
            assert!(self.read_more().await, "an answer before the end");
        };
        let head = String::from_utf8(self.take(end).await.unwrap()).unwrap();
        let mut lines = head.lines();
        let status = lines.next().unwrap().split(' ').nth(1).unwrap();
        let headers = lines.filter_map(|line| line.split_once(": "));
        Answer {
            status: status.parse().unwrap(),
            headers: headers
                .map(|(name, value)| (name.to_ascii_lowercase(), value.to_owned()))
                .collect(),
            body: Vec::new(),
        }
    }

    /// Sends `request` and reads its answer, whose length its head names.
    pub(crate) async fn send(&mut self, request: &str) -> Answer {
        self.write(request.as_bytes()).await;
        self.answer(request.starts_with("HEAD ")).await
    }

    pub(crate) async fn answer(&mut self, is_head: bool) -> Answer {
        let mut answer = self.head().await;
        let length = answer.header("content-length").map(str::parse);
        if let (Some(length), false) = (length, is_head) {
            answer.body = self.take(length.unwrap()).await.unwrap();
        }
        answer
    }

    /// Whether the server closes the connection.
    pub(crate) async fn is_closed(&mut self) -> bool {
        while self.read_more().await {}
        true
    }
}
