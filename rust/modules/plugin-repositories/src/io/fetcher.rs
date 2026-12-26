//! The process that asks a plugin repository for its index or for one package (ADR-0047).

use std::sync::Arc;
use std::thread;
use std::time::Duration;

use bytes::Bytes;
use fdash_application::ports::{
    ByteReader, CancelSource, Clock, HttpClient, HttpRequest, HttpResponse, LinkEvent, LinkEvents,
    MessageTransport,
};
use fdash_contracts::{
    Contract as _, IndexPackage, MAX_PLUGIN_INDEX_BYTES, RepositoryAnswer, RepositoryAnswerFailed,
    RepositoryAnswerIndex, RepositoryAnswerPackage, RepositoryRequest, Wire as _,
};
use fdash_domain::DomainError;
use sha2::{Digest as _, Sha256};

use super::address::{AllowedAddresses, redirected};
use super::index_reader::read_index;
use crate::rules::RepositoryProblem;
use crate::wire::repository_problem_to_dto;

const MAX_REDIRECTS: usize = 5;
/// An index has at most 1 MiB.
const INDEX_TIME: Duration = Duration::from_secs(30);
/// Enough for the largest package at 2 Mbit/s. One that stalls is given up earlier, by the core.
const PACKAGE_TIME: Duration = Duration::from_mins(5);
const CHUNK: usize = 64 * 1024;
const MAX_ETAG_BYTES: usize = 500;
const MAX_DETAIL_CHARACTERS: usize = 1000;

/// Why the process may end.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum FetcherEnd {
    /// The core has what it wanted, or is gone.
    LinkClosed,
    BrokenLink(String),
}

/// Answers the core's one request. Returns as soon as the link has ended, also in the middle of the work: the
/// caller must end the process then, which ends the work.
pub(super) fn run_fetcher(
    link: Arc<dyn MessageTransport>,
    mut events: LinkEvents,
    http: Arc<dyn HttpClient>,
    clock: Arc<dyn Clock>,
) -> FetcherEnd {
    let request = loop {
        match events.blocking_recv() {
            Some(LinkEvent::Message(message, _)) => match RepositoryRequest::parse(message) {
                Ok(request) => break request,
                Err(_) => return FetcherEnd::BrokenLink("A message is not a request".to_owned()),
            },
            event => {
                if let Some(end) = end_of(event) {
                    return end;
                }
            }
        }
    };
    let work = move || answer(&*link, &*http, &*clock, request);
    let started = thread::Builder::new()
        .name("fetcher".to_owned())
        .spawn(work);
    if let Err(error) = started {
        return FetcherEnd::BrokenLink(format!("No thread can be started: {error}"));
    }
    loop {
        if let Some(end) = end_of(events.blocking_recv()) {
            return end;
        }
    }
}

fn end_of(event: Option<LinkEvent>) -> Option<FetcherEnd> {
    match event {
        Some(LinkEvent::Message(..) | LinkEvent::Stream(_)) => None,
        Some(LinkEvent::Invalid(problem)) => Some(FetcherEnd::BrokenLink(problem)),
        Some(LinkEvent::Disconnected | LinkEvent::Exited(_)) | None => Some(FetcherEnd::LinkClosed),
    }
}

/// A problem with a text for the log.
type Failure = (RepositoryProblem, String);

fn answer(
    link: &dyn MessageTransport,
    http: &dyn HttpClient,
    clock: &dyn Clock,
    request: RepositoryRequest,
) {
    let fetcher = |test_origin, time| Fetcher {
        http,
        clock,
        allowed: AllowedAddresses { test_origin },
        ends_at: clock.elapsed().saturating_add(milliseconds(time)),
    };
    let answered = match request {
        RepositoryRequest::ReadIndex(request) => {
            let etag = request.etag.map(|etag| etag.to_string_lossy().into_owned());
            let url = request.url.to_string_lossy();
            let index = fetcher(request.test_origin, INDEX_TIME).index(&url, etag);
            index.map(|answer| {
                link.send(answer.to_json_text());
            })
        }
        RepositoryRequest::Download(request) => {
            fetcher(request.test_origin, PACKAGE_TIME).package(&request.package, link)
        }
    };
    if let Err((problem, detail)) = answered {
        let detail: String = detail.chars().take(MAX_DETAIL_CHARACTERS).collect();
        let failed = RepositoryAnswer::Failed(RepositoryAnswerFailed {
            problem: repository_problem_to_dto(problem),
            detail: Some(detail.as_str().into()),
        });
        // Without a link the core is gone.
        link.send(failed.to_json_text());
    }
}

fn milliseconds(time: Duration) -> i64 {
    i64::try_from(time.as_millis()).unwrap_or(i64::MAX)
}

struct Fetcher<'work> {
    http: &'work dyn HttpClient,
    clock: &'work dyn Clock,
    allowed: AllowedAddresses,
    /// On the clock's `elapsed`.
    ends_at: i64,
}

impl Fetcher<'_> {
    fn index(&self, url: &str, etag: Option<String>) -> Result<RepositoryAnswer, Failure> {
        let asks_for_change = etag.is_some();
        let headers = etag.map(|etag| ("if-none-match".to_owned(), etag));
        let response = self.get(url, headers.as_slice())?;
        match response.status {
            200 => {}
            304 if asks_for_change => return Ok(RepositoryAnswer::Unchanged),
            status => return Err(refused(status)),
        }
        let etag = header(&response, "etag").filter(|etag| etag.len() <= MAX_ETAG_BYTES);
        let etag = etag.map(|etag| etag.as_str().into());
        let mut body = response.body;
        let mut bytes = Vec::new();
        let max = usize::try_from(MAX_PLUGIN_INDEX_BYTES).unwrap_or(usize::MAX);
        while let Some(chunk) = next(&mut *body)? {
            bytes.extend_from_slice(&chunk);
            if bytes.len() > max {
                let detail = format!("The index has more than {max} bytes");
                return Err((RepositoryProblem::TooLarge, detail));
            }
        }
        let index = read_index(&bytes, &self.allowed)?;
        Ok(RepositoryAnswer::Index(RepositoryAnswerIndex {
            index,
            etag,
        }))
    }

    /// Sends the package as a stream, which ends only when all of it is right.
    fn package(&self, package: &IndexPackage, link: &dyn MessageTransport) -> Result<(), Failure> {
        let wrong_size = |has: &str| {
            let detail = format!(
                "The package has {has} bytes, the index says {}",
                package.size
            );
            (RepositoryProblem::WrongSize, detail)
        };
        let url = package.url.to_string_lossy();
        // A compressed answer would have another length and other bytes.
        let headers = [("accept-encoding".to_owned(), "identity".to_owned())];
        let response = self.get(&url, &headers)?;
        if response.status != 200 {
            return Err(refused(response.status));
        }
        if let Some(length) = header(&response, "content-length")
            && length.parse() != Ok(package.size)
        {
            return Err(wrong_size(&length));
        }
        let mut stream = link.open_stream();
        let named = RepositoryAnswer::Package(RepositoryAnswerPackage {
            stream: stream.id().into(),
        });
        link.send(named.to_json_text());
        let mut body = response.body;
        let mut left = package.size;
        let mut hash = Sha256::new();
        while let Some(chunk) = next(&mut *body)? {
            let length = u64::try_from(chunk.len()).unwrap_or(u64::MAX);
            left = left.checked_sub(length).ok_or_else(|| wrong_size("more"))?;
            hash.update(&chunk);
            if stream.write_blocking(chunk).is_err() {
                // The core is gone; nobody hears how it ended.
                return Ok(());
            }
        }
        if left > 0 {
            return Err(wrong_size(&(package.size - left).to_string()));
        }
        let sha256 = hex(&hash.finalize());
        if sha256 != package.sha256 {
            let detail = format!("The package has the SHA-256 {sha256}");
            return Err((RepositoryProblem::WrongChecksum, detail));
        }
        // As above.
        let _ended = stream.end_blocking();
        Ok(())
    }

    /// Asks for an address and for those it leads to.
    fn get(&self, url: &str, headers: &[(String, String)]) -> Result<HttpResponse, Failure> {
        let mut url = url.to_owned();
        for _ in 0..=MAX_REDIRECTS {
            if !self.allowed.allows(&url) {
                let detail = format!("{url} is no https: address");
                return Err((RepositoryProblem::RefusedAddress, detail));
            }
            let left = self.ends_at.saturating_sub(self.clock.elapsed());
            let left = u64::try_from(left).unwrap_or(0).max(1);
            let response = self.http.fetch(HttpRequest {
                method: "GET".to_owned(),
                url: url.clone(),
                headers: headers.to_vec(),
                body: None,
                timeout: Duration::from_millis(left),
                // Who does not want it any more ends the process.
                signal: CancelSource::new().signal(),
            });
            let response =
                response.map_err(|error| (RepositoryProblem::Unreachable, told(&error)))?;
            if !matches!(response.status, 301 | 302 | 303 | 307 | 308) {
                return Ok(response);
            }
            let location = header(&response, "location").unwrap_or_default();
            url = redirected(&url, &location).ok_or_else(|| {
                let detail = format!("{url} leads to '{location}'");
                (RepositoryProblem::RefusedAddress, detail)
            })?;
        }
        let detail = format!("More than {MAX_REDIRECTS} redirects");
        Err((RepositoryProblem::RefusedAddress, detail))
    }
}

/// The next bytes; `None` at the end.
fn next(body: &mut dyn ByteReader) -> Result<Option<Bytes>, Failure> {
    let mut buffer = vec![0; CHUNK];
    let read = body.read(&mut buffer);
    let read = read.map_err(|error| (RepositoryProblem::Interrupted, told(&error)))?;
    buffer.truncate(read);
    Ok((read > 0).then(|| buffer.into()))
}

fn header(response: &HttpResponse, name: &str) -> Option<String> {
    let mut headers = response.headers.iter();
    let found = headers.find(|(known, _)| known == name);
    found.map(|(_, value)| value.clone())
}

fn refused(status: u16) -> Failure {
    let problem = match status {
        // GitHub answers 404 for what it does not show us.
        401 | 403 | 404 | 410 | 451 => RepositoryProblem::NotAvailable,
        _ => RepositoryProblem::ServerError,
    };
    (problem, format!("The server answered {status}"))
}

fn told(error: &DomainError) -> String {
    let reason = error.details.as_ref();
    let reason = reason.and_then(|details| details.get("reason")?.as_text());
    let reason = reason.map(|reason| format!(": {}", reason.to_string_lossy()));
    format!("{}{}", error.message, reason.unwrap_or_default())
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes.iter().fold(String::new(), |mut text, byte| {
        // A text takes everything.
        let _written = write!(text, "{byte:02x}");
        text
    })
}
