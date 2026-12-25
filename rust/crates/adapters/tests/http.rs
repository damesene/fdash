//! Outgoing HTTP, with a server that the test plays.

#![expect(clippy::unwrap_used, reason = "a test ends where its setup is wrong")]

use std::io::{BufReader, Read as _, Write as _};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use fdash_adapters::http::UreqHttpClient;
use fdash_application::ports::{
    ByteReader, CancelSource, HttpClient as _, HttpRequest, HttpResponse,
};
use fdash_domain::{DomainError, DomainErrorCode};

/// Long enough that no test ends by it.
const LONG: Duration = Duration::from_mins(5);

/// Answers one request with these bytes. The request arrives here, with the connection, which stays
/// open as long as the test keeps it.
fn serve(answer: impl Into<Vec<u8>>) -> (String, mpsc::Receiver<(String, TcpStream)>) {
    let answer = answer.into();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let (sender, requests) = mpsc::channel();
    thread::spawn(move || {
        let (mut connection, _) = listener.accept().unwrap();
        let request = read_request(&mut BufReader::new(&connection));
        connection.write_all(&answer).unwrap();
        // The test may have ended.
        drop(sender.send((request, connection)));
    });
    (format!("http://{address}/search"), requests)
}

fn read_request(connection: &mut impl std::io::BufRead) -> String {
    let mut request = String::new();
    while !request.ends_with("\r\n\r\n") {
        assert!(connection.read_line(&mut request).unwrap() > 0);
    }
    let lower = request.to_lowercase();
    let length = lower.split_once("content-length: ");
    let length = length.and_then(|(_, rest)| rest.lines().next()?.parse().ok());
    let body = connection.take(length.unwrap_or(0));
    request + &std::io::read_to_string(body).unwrap()
}

fn request(url: &str, source: &CancelSource) -> HttpRequest {
    HttpRequest {
        method: "POST".to_owned(),
        url: url.to_owned(),
        headers: vec![("accept".to_owned(), "application/json".to_owned())],
        body: Some(r#"{"q":"Alien"}"#.to_owned()),
        timeout: LONG,
        signal: source.signal(),
    }
}

fn get(url: &str) -> HttpRequest {
    HttpRequest {
        method: "get".to_owned(),
        body: None,
        ..request(url, &CancelSource::new())
    }
}

fn fetch(request: HttpRequest) -> Result<HttpResponse, DomainError> {
    UreqHttpClient::new().fetch(request)
}

#[test]
fn a_client_for_public_hosts_reaches_no_server_of_the_local_network() {
    for host in ["127.0.0.1", "192.168.0.1", "[::1]", "localhost"] {
        let request = get(&format!("https://{host}/index.json"));
        let refused = UreqHttpClient::for_public_hosts().fetch(request);
        let error = refused.err().unwrap();
        let details = error.details.unwrap();
        let reason = details.get("reason").unwrap().as_text().unwrap();
        let reason = reason.to_string_lossy();
        assert!(reason.contains("address of the local network"), "{reason}");
    }
}

fn text(mut body: Box<dyn ByteReader>) -> Result<String, DomainError> {
    let (mut all, mut buffer) = (Vec::new(), [0; 7]);
    loop {
        match body.read(&mut buffer)? {
            0 => return Ok(String::from_utf8(all).unwrap()),
            read => all.extend(buffer.iter().take(read)),
        }
    }
}

fn code<T>(result: Result<T, DomainError>) -> Option<DomainErrorCode> {
    result.err().map(|error| error.code)
}

#[test]
fn sends_the_request_and_answers_status_headers_and_body() {
    let (url, requests) = serve(
        "HTTP/1.1 200 OK\r\nX-B: 1\r\nx-a: 1\r\nX-A: 2\r\nset-cookie: a=1\r\nset-cookie: b=2\r\ncontent-length: 13\r\n\r\n{\"year\":1979}",
    );
    let answer = fetch(request(&url, &CancelSource::new())).unwrap();
    assert_eq!(answer.status, 200);
    let headers = [
        ("content-length", "13"),
        ("set-cookie", "a=1"),
        ("set-cookie", "b=2"),
        ("x-a", "1, 2"),
        ("x-b", "1"),
    ];
    let headers = headers.map(|(name, value)| (name.to_owned(), value.to_owned()));
    assert_eq!(answer.headers, headers);
    assert_eq!(text(answer.body).unwrap(), r#"{"year":1979}"#);
    let (sent, _) = requests.recv().unwrap();
    assert!(sent.starts_with("POST /search HTTP/1.1\r\n"), "{sent}");
    let lower = sent.to_lowercase();
    for line in [
        "accept: application/json",
        "content-type: text/plain;charset=utf-8",
    ] {
        assert!(lower.contains(&format!("{line}\r\n")), "{sent}");
    }
    assert!(sent.ends_with("\r\n\r\n{\"q\":\"Alien\"}"), "{sent}");
}

#[test]
fn answers_redirects_and_failures_of_the_server_as_they_are() {
    for status in ["302 Found", "404 Not Found", "500 Oh"] {
        let (url, requests) = serve(format!(
            "HTTP/1.1 {status}\r\nlocation: http://127.0.0.1:1/other\r\ncontent-length: 4\r\n\r\nhere"
        ));
        let answer = fetch(get(&url)).unwrap();
        assert!(status.starts_with(&answer.status.to_string()));
        let location = ("location".to_owned(), "http://127.0.0.1:1/other".to_owned());
        assert!(answer.headers.contains(&location));
        assert_eq!(text(answer.body).unwrap(), "here");
        assert!(requests.recv().unwrap().0.starts_with("GET /search "));
    }
}

#[test]
fn unpacks_a_compressed_body() {
    let mut packed = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    packed.write_all(b"hello hello hello").unwrap();
    let packed = packed.finish().unwrap();
    let length = packed.len();
    let head =
        format!("HTTP/1.1 200 OK\r\ncontent-encoding: gzip\r\ncontent-length: {length}\r\n\r\n");
    let (url, _requests) = serve([head.into_bytes(), packed].concat());
    let answer = fetch(get(&url)).unwrap();
    assert_eq!(text(answer.body).unwrap(), "hello hello hello");
}

#[test]
fn refuses_what_is_no_request() {
    let (method, header) = ("TRACE".to_owned(), ("a b".to_owned(), String::new()));
    let url = "http://127.0.0.1:1/";
    let body = Some("no".to_owned());
    for request in [
        HttpRequest { method, ..get(url) },
        HttpRequest {
            headers: vec![header],
            ..get(url)
        },
        HttpRequest { body, ..get(url) },
        get("http://"),
    ] {
        let asked = format!("{request:?}");
        assert_eq!(
            code(fetch(request)),
            Some(DomainErrorCode::IoError),
            "{asked}"
        );
    }
}

#[test]
fn fails_when_nobody_answers_in_time_or_at_all() {
    let (url, _requests) = serve("");
    let timeout = Duration::from_millis(10);
    let timed_out = fetch(HttpRequest {
        timeout,
        ..get(&url)
    });
    assert_eq!(code(timed_out), Some(DomainErrorCode::IoError));

    // The body counts too.
    let (url, _requests) = serve("HTTP/1.1 200 OK\r\ncontent-length: 9\r\n\r\nhalf");
    let timeout = Duration::from_millis(500);
    let half = fetch(HttpRequest {
        timeout,
        ..get(&url)
    });
    let ended = half.and_then(|answer| text(answer.body));
    assert_eq!(code(ended), Some(DomainErrorCode::IoError));

    // A server that speaks no TLS.
    let (url, _requests) = serve("HTTP/1.1 400 Bad\r\n\r\n");
    let refused = fetch(get(&url.replace("http:", "https:")));
    assert_eq!(code(refused), Some(DomainErrorCode::IoError));
}

#[test]
fn a_cancel_ends_the_wait_for_the_answer_and_for_the_body() {
    let source = CancelSource::new();
    let (url, requests) = serve("");
    let waiting = thread::spawn({
        let request = request(&url, &source);
        move || code(fetch(request))
    });
    // The server has the request now and never answers.
    let connection = requests.recv().unwrap();
    source.cancel();
    assert_eq!(waiting.join().unwrap(), Some(DomainErrorCode::Cancelled));
    drop(connection);

    let source = CancelSource::new();
    // Without a length, the closed connection looks like the end.
    let (url, _requests) = serve("HTTP/1.1 200 OK\r\n\r\nhalf");
    let mut body = fetch(request(&url, &source)).unwrap().body;
    let mut buffer = [0; 4];
    assert_eq!(body.read(&mut buffer).unwrap(), 4);
    let reading = thread::spawn(move || code(body.read(&mut buffer)));
    source.cancel();
    assert_eq!(reading.join().unwrap(), Some(DomainErrorCode::Cancelled));

    let already = fetch(request(&url, &source));
    assert_eq!(code(already), Some(DomainErrorCode::Cancelled));
}
