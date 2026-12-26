//! What `TextScans` promises, with scans played by a fake.

use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::FutureExt as _;
use futures_util::future::join;

use super::{FoundLine, MAX_SCANS, ScanSubject, ScanWatch, TextAt, TextScans};
use crate::ports::{SOURCE_CHANGED, ScannedFile, TextEncoding, TextScanEvent, TextScanTask};
use crate::testing::{FakeTextScanner, run, test_path};

const STEP: u64 = 4;
const LOG: &str = "/media/a.log";

#[derive(Default)]
struct Watch {
    heard: Mutex<Vec<String>>,
    refuses: bool,
}

#[async_trait]
impl ScanWatch for Watch {
    fn waits(&self) {
        self.heard.lock().unwrap().push("waits".into());
    }

    fn has_read(&self, read: u64, of: u64) {
        self.heard.lock().unwrap().push(format!("{read} of {of}"));
    }

    async fn check(&self) -> Result<(), DomainError> {
        let refused = || DomainError::new(DomainErrorCode::PermissionDenied, "No");
        if self.refuses { Err(refused()) } else { Ok(()) }
    }
}

fn subject(size: usize, mtime_ms: i64) -> ScanSubject {
    ScanSubject {
        file: ScannedFile {
            path: test_path(LOG),
            size: size as u64,
            mtime_ms,
            identity: Some("1:1".into()),
        },
        archive: None,
        encoding: TextEncoding::Utf8,
        plugins: None,
    }
}

fn setup(text: &str) -> (Arc<FakeTextScanner>, TextScans, ScanSubject) {
    let scanner = Arc::new(FakeTextScanner::default());
    scanner.seed(LOG, text);
    let scans = TextScans::with_steps(scanner.clone(), STEP);
    (scanner, scans, subject(text.len(), 1))
}

fn found(line: u64, byte: u64, lines: Option<u64>) -> FoundLine {
    FoundLine { line, byte, lines }
}

/// How many scans counted and how many looked for a place.
fn scans_of(scanner: &FakeTextScanner) -> (usize, usize) {
    let requests = scanner.requests.all();
    let counts = |request: &&_| {
        let request: &crate::ports::TextScanRequest = request;
        matches!(request.task, TextScanTask::Count(_))
    };
    let counted = requests.iter().filter(counts).count();
    (counted, requests.len() - counted)
}

#[test]
fn counts_only_as_far_as_needed_and_only_once() {
    let (scanner, scans, file) = setup("a\nb\nc\nd\ne\nf\n");
    let watch = Watch::default();
    let line = |at| run(scans.line(&file, at, &watch)).unwrap();
    assert_eq!(line(TextAt::Line(1)), found(1, 0, None));
    assert_eq!(scans_of(&scanner), (0, 0));
    assert_eq!(line(TextAt::Line(2)), found(2, 2, None));
    assert_eq!(scans_of(&scanner), (1, 1));
    assert_eq!(line(TextAt::Byte(11)), found(6, 10, None));
    assert_eq!(scans_of(&scanner), (2, 2));
    assert_eq!(line(TextAt::Line(99)), found(6, 10, Some(6)));
    assert_eq!(line(TextAt::Byte(5)), found(3, 4, Some(6)));
    assert_eq!(scans_of(&scanner), (3, 4));
}

#[test]
fn a_file_that_grew_is_counted_on_and_one_that_was_replaced_anew() {
    let (scanner, scans, file) = setup("a\nb\nc\nd\ne");
    let watch = Watch::default();
    let last = |file: &ScanSubject| run(scans.line(file, TextAt::Line(99), &watch)).unwrap();
    assert_eq!(last(&file), found(5, 8, Some(5)));

    let grown = "a\nb\nc\nd\ne\nf";
    scanner.seed(LOG, grown);
    scanner.requests.take();
    assert_eq!(last(&subject(grown.len(), 2)), found(6, 10, Some(6)));
    let first = scanner.requests.all().remove(0);
    assert_eq!(
        first.task,
        TextScanTask::Count(std::iter::once(2..3).collect())
    );
    assert_eq!(first.tail.map(|tail| tail.end), Some(9));

    let other = "aa\nbb\ncc\ndd\nee\nff\n";
    scanner.seed(LOG, other);
    assert_eq!(last(&subject(other.len(), 3)), found(6, 15, Some(6)));
}

#[test]
fn those_who_ask_for_the_same_file_share_one_count() {
    let (scanner, scans, file) = setup("a\nb\nc\nd\ne\nf\n");
    let (one, two) = (Watch::default(), Watch::default());
    let both = join(
        scans.line(&file, TextAt::Line(6), &one),
        scans.line(&file, TextAt::Byte(11), &two),
    );
    let (first, second) = run(both);
    assert_eq!((first.unwrap().line, second.unwrap().line), (6, 6));
    assert_eq!(scans_of(&scanner).0, 1);
}

#[test]
fn more_scans_than_may_run_wait_and_say_so() {
    let (scanner, scans, file) = setup("a\nb\nc\nd\n");
    scanner.hangs.store(true, Ordering::Relaxed);
    let watches: Vec<_> = (0..=MAX_SCANS).map(|_| Watch::default()).collect();
    let files = (0..).map(|time| subject(file.file.size.try_into().unwrap(), time));
    let files: Vec<_> = files.take(watches.len()).collect();
    let mut asked: Vec<_> = files
        .iter()
        .zip(&watches)
        .map(|(file, watch)| Box::pin(scans.line(file, TextAt::Line(3), watch)))
        .collect();
    for asked in &mut asked {
        assert!(asked.as_mut().now_or_never().is_none());
    }
    assert_eq!(scanner.requests.all().len(), MAX_SCANS);
    let told: Vec<_> = watches
        .iter()
        .map(|it| it.heard.lock().unwrap().len())
        .collect();
    assert_eq!(told, [0, 0, 0, 0, 1]);
    // One went away, so the next begins.
    drop(asked.remove(0));
    assert!(asked.last_mut().unwrap().as_mut().now_or_never().is_none());
    assert_eq!(scanner.requests.all().len(), MAX_SCANS + 1);
}

#[test]
fn a_scan_ends_when_it_may_not_go_on_and_with_its_own_failure() {
    let (scanner, scans, file) = setup("a\nb\nc\nd\n");
    let refusing = Watch {
        refuses: true,
        ..Watch::default()
    };
    scanner.report_first(vec![Ok(TextScanEvent::Progress(4))]);
    let refused = run(scans.line(&file, TextAt::Line(3), &refusing)).unwrap_err();
    assert_eq!(refused.code, DomainErrorCode::PermissionDenied);

    let watch = Watch::default();
    let changed = DomainError::new(DomainErrorCode::Conflict, "Changed")
        .with_details([("reason", SOURCE_CHANGED.into())]);
    scanner.report_first(vec![Ok(TextScanEvent::Progress(4)), Err(changed.clone())]);
    let failed = run(scans.line(&file, TextAt::Line(3), &watch)).unwrap_err();
    assert_eq!(failed, changed);
    assert_eq!(*watch.heard.lock().unwrap(), ["4 of 8"]);
    // Nothing of it stays.
    assert_eq!(
        run(scans.line(&file, TextAt::Line(3), &watch))
            .unwrap()
            .byte,
        4
    );
}
