//! The scans of a text file that a plugin page asks for by its token.

use std::num::NonZeroU64;

use fdash_application::plugins::PluginFileAccess;
use fdash_application::ports::{TextEncoding, TextMatch, TextScanTask, WantedMatches};
use fdash_application::testing::{FixedAccessPolicy, TestCore, test_path as p};
use fdash_application::text_scans::{FoundLine, ScanNews, TextAt};
use fdash_application::use_cases::{
    FILE_URL_SECONDS, FileUrlGrant, TextFinding, TextLineFound, TextQuery,
};
use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::StreamExt as _;

use super::plugin_core::{PluginCore, builtin, code};
use super::plugin_pages::viewer;

const TEXT: &str = "one\ntwo\nthree";
const REFUSED: Option<DomainErrorCode> = Some(DomainErrorCode::PermissionDenied);

fn setup() -> PluginCore {
    let core = TestCore::new(FixedAccessPolicy::allow());
    core.media.seed_file("/docs/a.txt", TEXT);
    core.text_scanner.seed("/media/docs/a.txt", TEXT);
    let packages = [
        viewer("text", PluginFileAccess::Read),
        viewer("blind", PluginFileAccess::None),
    ];
    PluginCore::with(core, packages.map(builtin), |_| {})
}

impl PluginCore {
    fn text_url(&self, plugin_id: &str, path: &str) -> Result<FileUrlGrant, DomainError> {
        let create = &self.use_cases.create_text_url;
        self.run(create.execute(&self.owner, plugin_id, &p(path)))
    }

    fn line(&self, token: &str, at: TextAt) -> Result<TextLineFound, DomainError> {
        let read = &self.use_cases.read_text_lines;
        self.run(async {
            let news = read.execute(token, TextEncoding::Utf8, at).await?;
            let news: Vec<_> = news.collect().await;
            match news.into_iter().last().unwrap()? {
                ScanNews::Found(found) => Ok(found),
                other => panic!("Ended with {other:?}"),
            }
        })
    }
}

#[test]
fn finds_lines_of_the_file_of_its_token_until_it_expires() {
    let test = setup();
    let grant = test.text_url("text", "/media/docs/a.txt").unwrap();
    assert_eq!(grant.expires_in_seconds, FILE_URL_SECONDS);
    let third = FoundLine {
        line: 3,
        byte: 8,
        lines: Some(3),
    };
    for at in [TextAt::Line(3), TextAt::Line(100), TextAt::Byte(10)] {
        let found = test.line(&grant.token, at).unwrap();
        assert_eq!((found.line, found.size), (third, 13), "{at:?}");
    }
    test.core.clock.advance(i64::from(FILE_URL_SECONDS) * 1000);
    assert_eq!(code(&test.line(&grant.token, TextAt::Line(1))), REFUSED);
}

#[test]
fn a_token_for_the_content_finds_no_lines_and_one_for_lines_reads_no_content() {
    let test = setup();
    let path = "/media/docs/a.txt";
    let lines = test.text_url("text", path).unwrap().token;
    let create = &test.use_cases.create_file_url;
    let content = test.run(create.execute(&test.owner, "text", &p(path)));
    let content = content.unwrap().token;
    assert_eq!(code(&test.line(&content, TextAt::Line(1))), REFUSED);
    let read = &test.use_cases.read_content_by_capability;
    let read = test.run(read.execute(&lines, &|_| Ok(None)));
    assert_eq!(code(&read), REFUSED);
}

#[test]
fn gives_a_token_only_for_files_and_to_plugins_that_may_read_them() {
    let test = setup();
    let refusal = |plugin_id, path| code(&test.text_url(plugin_id, path));
    assert_eq!(refusal("blind", "/media/docs/a.txt"), REFUSED);
    let folder = refusal("text", "/media/docs");
    assert_eq!(folder, Some(DomainErrorCode::ValidationError));
    let missing = refusal("text", "/media/docs/none.txt");
    assert_eq!(missing, Some(DomainErrorCode::NotFound));
}

#[test]
fn a_disabled_plugin_starts_no_scan() {
    let test = setup();
    let token = test.text_url("text", "/media/docs/a.txt").unwrap().token;
    test.disable("text");
    assert_eq!(code(&test.line(&token, TextAt::Line(2))), REFUSED);
    assert!(test.core.text_scanner.requests.all().is_empty());
}

fn query(text: &str) -> TextQuery {
    TextQuery {
        query: text.to_owned(),
        match_case: false,
        from: None,
        to: None,
        is_back: false,
        limit: NonZeroU64::new(10),
    }
}

impl PluginCore {
    /// What a search in the file finds, as its answer says it.
    fn find(&self, query: TextQuery) -> Vec<TextFinding> {
        let token = self.text_url("text", "/media/docs/a.txt").unwrap().token;
        let read = &self.use_cases.read_text_matches;
        self.run(async {
            let news = read.execute(&token, TextEncoding::Utf8, query).await;
            let news: Vec<_> = news.unwrap().collect().await;
            news.into_iter()
                .filter_map(|news| match news.unwrap() {
                    ScanNews::Found(found) => Some(found),
                    _ => None,
                })
                .collect()
        })
    }
}

const fn found(byte: u64, bytes: u64) -> TextFinding {
    TextFinding::Match(TextMatch { byte, bytes })
}

const fn end(matches: Option<u64>) -> TextFinding {
    TextFinding::End { size: 13, matches }
}

#[test]
fn searches_between_two_places_forward_and_back() {
    let test = setup();
    assert_eq!(test.find(query("T")), [found(4, 1), found(8, 1), end(None)]);
    let back = TextQuery {
        is_back: true,
        to: Some(8),
        ..query("t")
    };
    assert_eq!(test.find(back), [found(4, 1), end(None)]);
    let requests = test.core.text_scanner.requests.all();
    let within = &requests.last().unwrap().task;
    let TextScanTask::Matches(search) = within else {
        panic!("Not a search: {within:?}");
    };
    assert_eq!(
        (search.within.clone(), search.wanted),
        (0..8, WantedMatches::Last(10))
    );
}

#[test]
fn counts_the_matches_of_the_whole_file() {
    let count = TextQuery {
        limit: None,
        ..query("e")
    };
    let part = TextFinding::Part {
        byte: 0,
        bytes: 13,
        matches: 3,
    };
    assert_eq!(setup().find(count), [part, end(Some(3))]);
}

#[test]
fn a_search_past_the_end_needs_no_scan() {
    let test = setup();
    let past = TextQuery {
        from: Some(100),
        ..query("e")
    };
    assert_eq!(test.find(past), [end(None)]);
    assert!(test.core.text_scanner.requests.all().is_empty());
}
