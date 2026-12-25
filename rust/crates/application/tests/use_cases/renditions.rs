//! Hints and renditions of files.

use std::sync::Arc;
use std::sync::atomic::Ordering;

use fdash_application::plugins::{
    ManifestContentRule, ManifestFileType, ManifestIcon, ManifestMagic, ManifestRendition,
    PluginManifestInfo,
};
use fdash_application::ports::{
    CancelSource, DiscoveredPlugin, GuestBytes, Placeholder, PluginGuestAnswer, PluginGuestCall,
    PluginRendition, Render, UrlSigner as _, byte_source,
};
use fdash_application::testing::{
    FakeUrlSigner, FixedAccessPolicy, InMemoryVfs, TestCore, discovered, test_manifest,
    test_path as p,
};
use fdash_application::use_cases::{
    FileHint, FileHintError, FileHintRequest, ProbedType, RenditionContent, RenditionFacts,
    RenditionHint, RenditionLink,
};
use fdash_domain::{DomainError, DomainErrorCode, PixelSize, PluginSource, RenditionFormat};
use futures_util::FutureExt as _;
use futures_util::future::join3;

use super::plugin_core::{PluginCore, builtin, bytes_of, code, plugin_error};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";
const HOUR_MS: i64 = 60 * 60 * 1000;

/// The file types `image` (`.png`, `.jpg`), `video` (`.ts`) and `text` (`.ts`, `.txt`), with rules for
/// their content.
fn file_types() -> PluginManifestInfo {
    let magic = |priority, parts: &[(usize, &str)]| ManifestContentRule {
        priority,
        magic: Some(
            parts
                .iter()
                .map(|(offset, hex)| ManifestMagic {
                    offset: *offset,
                    hex: (*hex).to_owned(),
                })
                .collect(),
        ),
        text: false,
    };
    let text = ManifestContentRule {
        priority: 10,
        magic: None,
        text: true,
    };
    let file_type = |id: &str, extensions: &[&str], rule| ManifestFileType {
        id: id.to_owned(),
        title: id.into(),
        extensions: extensions.iter().map(|name| (*name).to_owned()).collect(),
        mime_types: Vec::new(),
        icon: ManifestIcon {
            file: "i.svg".to_owned(),
            svg: Some("<svg/>".to_owned()),
        },
        badge: None,
        content: vec![rule],
    };
    let mut manifest = test_manifest("file-types");
    manifest.contributes.file_types = vec![
        file_type("image", &[".png", ".jpg"], magic(50, &[(0, "89504e47")])),
        file_type(
            "video",
            &[".ts"],
            magic(60, &[(0, "47"), (188, "47"), (376, "47")]),
        ),
        file_type("text", &[".ts", ".txt"], text),
    ];
    manifest
}

/// A plugin that makes renditions of these types and extensions.
fn renditions(id: &str, file_types: &[&str], extensions: &[&str]) -> PluginManifestInfo {
    let texts = |texts: &[&str]| texts.iter().map(|text| (*text).to_owned()).collect();
    let mut manifest = test_manifest(id);
    manifest.capabilities.uses = vec!["renditions".to_owned()];
    manifest.contributes.renditions = vec![ManifestRendition {
        id: "image".to_owned(),
        file_types: texts(file_types),
        extensions: texts(extensions),
    }];
    manifest
}

/// What a plugin makes: 128 x 64 pixels, with a placeholder.
fn rendition() -> PluginRendition {
    PluginRendition {
        format: RenditionFormat::Webp,
        size: size(128, 64),
        source_size: None,
        placeholder: Some(placeholder()),
        bytes: GuestBytes(byte_source(vec![1, 2, 3])),
    }
}

fn placeholder() -> Placeholder {
    Placeholder {
        format: "thumbhash".into(),
        value: "AAAA".into(),
    }
}

const fn size(width: u32, height: u32) -> PixelSize {
    PixelSize { width, height }
}

fn setup_with(packages: impl IntoIterator<Item = DiscoveredPlugin>) -> PluginCore {
    let core = TestCore::new(FixedAccessPolicy::allow());
    let png = |rest: &[u8]| [PNG, rest].concat();
    let transport_stream = [b"G".as_slice(), &[0xff; 187], b"G", &[0xff; 187], b"G"].concat();
    let files = [
        ("/a.png", png(b"pixels")),
        ("/clip.ts", transport_stream),
        ("/code.ts", b"export const a = 1;\n".into()),
        ("/README", b"Read me.\n".into()),
        ("/photo", png(b"xx")),
        ("/photo.txt", png(b"\0\0pixels")),
        ("/drawing.png", b"<svg/>\n".into()),
        ("/big.png", vec![b'x'; 40]),
    ];
    for (path, content) in files {
        core.media.seed_file(path, content);
    }
    let packages: Vec<_> = [builtin(file_types())]
        .into_iter()
        .chain(packages)
        .collect();
    let test = PluginCore::with(core, packages, |deps| {
        deps.limits.renditions.max_input_bytes = 32;
    });
    test.make(rendition);
    test
}

fn setup() -> PluginCore {
    setup_with([builtin(renditions("thumbs", &[], &[".png"]))])
}

fn ask(path: &str) -> FileHintRequest {
    FileHintRequest {
        path: p(path),
        probe: false,
        any_type: false,
        rendition: false,
        facts: false,
    }
}

fn ask_rendition(path: &str) -> FileHintRequest {
    FileHintRequest {
        rendition: true,
        ..ask(path)
    }
}

impl PluginCore {
    /// Plugins answer renders with what `make` makes.
    fn make(&self, make: impl Fn() -> PluginRendition + Send + Sync + 'static) {
        self.answer_with(move |_, _| Ok(PluginGuestAnswer::Render(make())));
    }

    fn hints(&self, items: &[FileHintRequest], edge: f64) -> Result<Vec<FileHint>, DomainError> {
        let hints = &self.use_cases.get_file_hints;
        self.run(hints.execute(&self.owner, items, edge))
    }

    fn types(&self, items: &[FileHintRequest]) -> Vec<Option<ProbedType>> {
        let hints = self.hints(items, 128.0).unwrap();
        hints.into_iter().map(|hint| hint.content_type).collect()
    }

    fn rendition_hint(&self, path: &str, edge: f64) -> RenditionHint {
        let mut hints = self.hints(&[ask_rendition(path)], edge).unwrap();
        hints.pop().unwrap().rendition.unwrap()
    }

    fn token(&self, path: &str) -> String {
        link(self.rendition_hint(path, 256.0)).token
    }

    fn read(&self, token: &str) -> Result<RenditionContent, DomainError> {
        self.run(self.use_cases.read_rendition.execute(token, None))
    }

    /// The renders plugins were asked for.
    fn renders(&self) -> Vec<Render> {
        let calls = self.calls.all().into_iter();
        let renders = calls.map(|(_, call)| match call {
            PluginGuestCall::Render(render) => render,
            other => panic!("not a render: {other:?}"),
        });
        renders.collect()
    }
}

fn link(hint: RenditionHint) -> RenditionLink {
    match hint {
        RenditionHint::Ready(link) | RenditionHint::Available(link) => link,
        other => panic!("no rendition: {other:?}"),
    }
}

fn known(id: &str) -> ProbedType {
    ProbedType::Known(id.to_owned())
}

#[test]
fn tells_ambiguous_and_missing_extensions_apart_by_content_without_plugin_code() {
    let test = setup();
    let items = [
        "/media/clip.ts",
        "/media/code.ts",
        "/media/README",
        "/media/photo",
    ];
    let items = items.map(|path| FileHintRequest {
        probe: true,
        ..ask(path)
    });
    let expected = ["video", "text", "text", "image"].map(|id| Some(known(id)));
    assert_eq!(test.types(&items), expected);
    assert!(test.calls.is_empty());
}

#[test]
fn knows_a_small_file_by_content_when_its_provider_tells_no_size() {
    let mut core = TestCore::new(FixedAccessPolicy::allow());
    let media = InMemoryVfs::new(&p("/media"), core.clock.clone()).without_sizes();
    media
        .seed_file("/README", "Read me.\n")
        .seed_file("/photo", PNG);
    core.media = Arc::new(media);
    let test = PluginCore::with(core, [builtin(file_types())], |_| {});
    let items = ["/media/README", "/media/photo"].map(|path| FileHintRequest {
        probe: true,
        ..ask(path)
    });
    let expected = ["text", "image"].map(|id| Some(known(id)));
    assert_eq!(test.types(&items), expected);
}

#[test]
fn finds_a_wrong_extension_only_when_asked_for_any_type_by_magic_rules_alone() {
    let test = setup();
    let types = |any_type| {
        let paths = ["/media/photo.txt", "/media/drawing.png", "/media/code.ts"];
        let items = paths.map(|path| FileHintRequest {
            probe: true,
            any_type,
            ..ask(path)
        });
        test.types(&items)
    };
    let unknown = || Some(ProbedType::Unknown);
    // The list's look: only the types of the extension; nothing matches, the extension decides.
    assert_eq!(types(false), [unknown(), unknown(), Some(known("text"))]);
    // Opening and Info: a PNG named .txt is an image; text named .png keeps its type (no text rule).
    assert_eq!(
        types(true),
        [Some(known("image")), unknown(), Some(known("text"))]
    );
}

#[test]
fn offers_a_rendition_with_a_token_then_its_placeholder_once_it_is_cached() {
    let test = setup();
    let offered = test.rendition_hint("/media/a.png", 90.0);
    let RenditionHint::Available(first) = offered else {
        panic!("not available: {offered:?}");
    };
    assert_eq!(
        (first.edge, &first.facts),
        (128, &RenditionFacts::default())
    );
    let made = test.read(&first.token).unwrap();
    assert_eq!(made.info.size, size(128, 64));
    assert_eq!(made.info.placeholder, Some(placeholder()));
    assert_eq!(bytes_of(made.bytes), [1, 2, 3]);
    let facts = RenditionFacts {
        placeholder: Some(placeholder()),
        pixel_size: None,
    };
    let ready = RenditionHint::Ready(RenditionLink { facts, ..first });
    assert_eq!(test.rendition_hint("/media/a.png", 90.0), ready);
}

const PHOTO: PixelSize = size(4000, 3000);

fn photo_facts() -> RenditionFacts {
    RenditionFacts {
        placeholder: Some(placeholder()),
        pixel_size: Some(PHOTO),
    }
}

fn photo() -> PluginRendition {
    PluginRendition {
        source_size: Some(PHOTO),
        ..rendition()
    }
}

#[test]
fn gives_a_viewers_larger_size_what_the_lists_thumbnail_told() {
    let test = setup();
    test.make(photo);
    let thumbnail = link(test.rendition_hint("/media/a.png", 128.0));
    test.read(&thumbnail.token).unwrap();
    // Nothing is made at 2048 yet, but the thumbnail's placeholder and the photo's size are known.
    let RenditionHint::Available(large) = test.rendition_hint("/media/a.png", 1900.0) else {
        panic!("made already");
    };
    assert_eq!((large.edge, large.facts), (2048, photo_facts()));
}

#[test]
fn makes_the_smallest_rendition_for_a_viewer_asking_facts() {
    let test = setup();
    test.make(photo);
    // A list's ask never makes one.
    let listed = link(test.rendition_hint("/media/a.png", 1900.0));
    assert_eq!(listed.facts, RenditionFacts::default());
    assert!(test.calls.is_empty());
    let with_facts = |path| FileHintRequest {
        facts: true,
        ..ask_rendition(path)
    };
    // The second time it is cached, and nothing is made.
    for _ in 0..2 {
        let mut hints = test.hints(&[with_facts("/media/a.png")], 1900.0).unwrap();
        let hint = hints.pop().unwrap().rendition.unwrap();
        let RenditionHint::Available(large) = hint else {
            panic!("not available: {hint:?}");
        };
        assert_eq!((large.edge, large.facts), (2048, photo_facts()));
        let edges: Vec<_> = test
            .renders()
            .iter()
            .map(|render| render.max_edge)
            .collect();
        assert_eq!(edges, [128]);
    }
    let two = ["/media/a.png", "/media/b.png"].map(with_facts);
    let refused = code(&test.hints(&two, 128.0));
    assert_eq!(refused, Some(DomainErrorCode::ValidationError));
}

#[test]
fn takes_a_rendition_smaller_than_its_bucket_as_the_size_of_the_source() {
    let test = setup();
    let small = size(300, 200);
    test.make(move || PluginRendition {
        size: small,
        placeholder: None,
        ..rendition()
    });
    let shown = link(test.rendition_hint("/media/a.png", 1000.0));
    assert_eq!(shown.facts.pixel_size, None);
    test.read(&shown.token).unwrap();
    // Asked 1024, made 300 x 200: a rendition is never enlarged, so that is the whole image.
    for edge in [1000.0, 2000.0] {
        let facts = link(test.rendition_hint("/media/a.png", edge)).facts;
        assert_eq!(facts.pixel_size, Some(small));
    }
}

#[test]
fn answers_none_for_files_no_plugin_covers_and_lets_a_probed_type_rule_out_the_extension() {
    let test = setup_with([builtin(renditions("thumbs", &["image"], &[".ts"]))]);
    let probed = |path| FileHintRequest {
        probe: true,
        ..ask_rendition(path)
    };
    let items = [
        probed("/media/code.ts"),
        probed("/media/photo"),
        ask_rendition("/media/README"),
    ];
    let hints = test.hints(&items, 128.0).unwrap();
    let hints: Vec<_> = hints
        .into_iter()
        .map(|hint| hint.rendition.unwrap())
        .collect();
    let [
        RenditionHint::None,
        RenditionHint::Available(_),
        RenditionHint::None,
    ] = &hints[..]
    else {
        panic!("{hints:?}");
    };
}

#[test]
fn gives_an_error_for_a_gone_file_and_a_folder_and_refuses_too_many_items() {
    let test = setup();
    let items = [ask_rendition("/media/gone.png"), ask("/media/docs")];
    let hints = test.hints(&items, 128.0).unwrap();
    let errors: Vec<_> = hints.iter().map(|hint| hint.error).collect();
    let gone = FileHintError::Unreadable(DomainErrorCode::NotFound);
    assert_eq!(errors, [Some(gone), Some(FileHintError::NotAFile)]);
    let many = vec![ask("/media/a.png"); 201];
    let refused = code(&test.hints(&many, 128.0));
    assert_eq!(refused, Some(DomainErrorCode::ValidationError));
}

#[test]
fn prefers_an_installed_rendition_plugin_over_a_built_in_one() {
    let installed = renditions("z-installed", &[], &[".png"]);
    let test = setup_with([
        builtin(renditions("a-builtin", &[], &[".png"])),
        discovered(installed, PluginSource::Installed),
    ]);
    test.read(&test.token("/media/a.png")).unwrap();
    let asked: Vec<_> = test.calls.all().into_iter().map(|(id, _)| id).collect();
    assert_eq!(asked, ["z-installed"]);
}

#[test]
fn makes_a_rendition_once_and_serves_the_cache_afterwards() {
    let test = setup();
    let token = test.token("/media/a.png");
    for _ in 0..2 {
        let content = test.read(&token).unwrap();
        assert_eq!(bytes_of(content.bytes), [1, 2, 3]);
    }
    let renders = test.renders();
    let [render] = renders.as_slice() else {
        panic!("not one render: {renders:?}");
    };
    assert_eq!((&*render.rendition_id, render.max_edge), ("image", 256));
    assert_eq!(test.core.rendition_cache.reads.len(), 1);
}

/// A path below its root alone would give one root the images of another.
#[test]
fn keeps_equal_files_of_two_roots_apart() {
    let test = setup();
    let content = [PNG, b"pixels"].concat();
    test.core.backup.seed_file("/a.png", content);
    let media = link(test.rendition_hint("/media/a.png", 256.0));
    test.read(&media.token).unwrap();
    let backup = test.rendition_hint("/backup/a.png", 256.0);
    assert!(matches!(backup, RenditionHint::Available(_)), "{backup:?}");
}

#[test]
fn shares_one_render_between_equal_requests_and_renders_one_at_a_time() {
    let test = setup();
    let small = test.token("/media/a.png");
    let large = link(test.rendition_hint("/media/a.png", 1024.0)).token;
    let read = |token| test.use_cases.read_rendition.execute(token, None);
    let reads = join3(read(&small), read(&small), read(&large));
    let (first, second, third) = test.run(reads);
    for content in [first, second, third] {
        content.unwrap();
    }
    assert_eq!(test.calls.len(), 2);
    let most = &test.core.plugin_hosts.most_at_once;
    assert_eq!(most.load(Ordering::SeqCst), 1);
}

#[test]
fn drops_a_request_everyone_left_before_its_turn() {
    let test = setup();
    let token = test.token("/media/a.png");
    let gone = CancelSource::new();
    gone.cancel();
    let read = &test.use_cases.read_rendition;
    let left = || read.execute(&token, Some(gone.signal()));
    let result = test.run(left());
    assert_eq!(code(&result), Some(DomainErrorCode::Cancelled));
    assert!(test.calls.is_empty());
    // One who still waits gets it, also when another who asked before is gone.
    let waits = read.execute(&token, None);
    let (_, waited, _) = test.run(join3(left(), waits, left()));
    waited.unwrap();
    assert_eq!(test.calls.len(), 1);
}

#[test]
fn remembers_an_expected_failure_and_restarts_the_plugins_host() {
    let test = setup();
    test.answer_with(|_, _| Err(plugin_error("invalidInput")));
    let token = test.token("/media/a.png");
    for _ in 0..2 {
        let refused = test.read(&token);
        assert_eq!(code(&refused), Some(DomainErrorCode::Unsupported));
    }
    assert_eq!(test.core.plugin_hosts.recycled.all(), ["thumbs"]);
    assert_eq!(test.calls.len(), 1);
    let hint = test.rendition_hint("/media/a.png", 256.0);
    assert_eq!(hint, RenditionHint::Failed { edge: 256 });
}

#[test]
fn tries_again_after_an_unexpected_failure_before_the_file_was_read() {
    let test = setup();
    test.answer_with(|_, _| Err(plugin_error("crashed")));
    let token = test.token("/media/a.png");
    for _ in 0..2 {
        test.read(&token).unwrap_err();
    }
    assert_eq!(test.calls.len(), 2);
}

/// A file that ends its plugin's process again and again would have the plugin disabled.
#[test]
fn does_not_try_a_file_again_that_ended_the_plugins_process_while_it_was_read() {
    for reason in ["crashed", "timeout"] {
        let test = setup();
        test.core
            .media
            .seed_file("/b.png", [PNG, b"pixels"].concat());
        let small = link(test.rendition_hint("/media/a.png", 128.0)).token;
        test.read(&small).unwrap();
        test.answer_with(move |call, _| {
            if let PluginGuestCall::Render(render) = call {
                let read = render.source.source.read(0, 1).now_or_never();
                drop(read.unwrap().unwrap());
            }
            Err(plugin_error(reason))
        });
        let token = test.token("/media/a.png");
        let first = test.read(&token);
        assert_eq!(code(&first), Some(DomainErrorCode::PluginError));
        let again = test.read(&token);
        assert_eq!(code(&again), Some(DomainErrorCode::Unsupported));
        assert_eq!(test.calls.len(), 2);
        // The same in every size but the one that was made before.
        for edge in [256, 1024] {
            let hint = test.rendition_hint("/media/a.png", f64::from(edge));
            assert_eq!(hint, RenditionHint::Failed { edge });
        }
        test.read(&small).unwrap();
        // Another file, and the file once it has changed, are tried.
        test.read(&test.token("/media/b.png")).unwrap_err();
        test.core.clock.advance(5_000);
        let changed = [PNG, b"changed"].concat();
        test.core.media.seed_file("/a.png", changed);
        test.read(&test.token("/media/a.png")).unwrap_err();
        assert_eq!(test.calls.len(), 4);
    }
}

#[test]
fn refuses_files_above_the_input_limit_without_asking_the_plugin() {
    let test = setup();
    let refused = test.read(&test.token("/media/big.png"));
    assert_eq!(code(&refused), Some(DomainErrorCode::Unsupported));
    assert!(test.calls.is_empty());
}

#[test]
fn refuses_a_token_of_a_changed_file_a_disabled_plugin_or_another_key() {
    let test = setup();
    let token = test.token("/media/a.png");
    let forged = test.read(&FakeUrlSigner { key: "other" }.sign("{}"));
    assert_eq!(code(&forged), Some(DomainErrorCode::PermissionDenied));
    test.core.clock.advance(5_000);
    test.core
        .media
        .seed_file("/a.png", [PNG, b"changed"].concat());
    let changed = test.read(&token);
    assert_eq!(code(&changed), Some(DomainErrorCode::NotFound));
    let token = test.token("/media/a.png");
    test.disable("thumbs");
    let disabled = test.read(&token);
    assert_eq!(code(&disabled), Some(DomainErrorCode::NotFound));
}

#[test]
fn expires_a_token_within_a_day_and_keeps_its_url_for_a_step() {
    let test = setup();
    let clock = &test.core.clock;
    // The clock starts at midnight.
    clock.advance(7 * HOUR_MS);
    let token = test.token("/media/a.png");
    clock.advance(5 * HOUR_MS - 60_000);
    // The same step (06:00 to 12:00): the same token, so the browser's copy is used again.
    assert_eq!(test.token("/media/a.png"), token);
    // Valid until 06:00 the next day: 18 h 1 min from 11:59.
    let fresh = test.read(&token).unwrap();
    assert_eq!(fresh.max_age_seconds, (18 * 60 + 1) * 60);
    clock.advance(60_000);
    assert_ne!(test.token("/media/a.png"), token);
    clock.advance(18 * HOUR_MS);
    let expired = test.read(&token);
    assert_eq!(code(&expired), Some(DomainErrorCode::PermissionDenied));
}
