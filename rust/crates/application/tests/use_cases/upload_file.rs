//! Uploading one file: names, conflicts and what is left behind.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use fdash_application::ports::{
    AccessAction, AccessPolicy, AccessResource, ByteSource, Clock as _,
};
use fdash_application::testing::{InMemoryVfs, test_path};
use fdash_application::use_cases::{UploadConflict, UploadRequest, UseCaseDeps};
use fdash_domain::{DomainError, DomainErrorCode, Entry, NameCharset, NameRules, UserIdentity};
use futures_util::{StreamExt as _, future, stream};

use super::support::{Refusing, Setup, bytes, code, detail, name, root};

const HOUR_MS: i64 = 60 * 60 * 1000;

pub(crate) const WINDOWS_NAMES: NameRules = NameRules {
    charset: NameCharset::Windows,
    requires_utf8: true,
    max_length: 255,
};

struct Uploads {
    test: Setup,
    media: Arc<InMemoryVfs>,
}

fn setup(names: Option<NameRules>, change: impl FnOnce(&mut UseCaseDeps)) -> Uploads {
    setup_on(
        |media| media.with_capabilities(|can| can.name_rules = names),
        change,
    )
}

/// With other settings of the root.
fn setup_on(
    settings: impl FnOnce(InMemoryVfs) -> InMemoryVfs,
    change: impl FnOnce(&mut UseCaseDeps),
) -> Uploads {
    let mut media = None;
    let test = Setup::with(
        |core| {
            let made = settings(root(core, "/media"));
            made.seed_file("/up/a.txt", "old").seed_dir("/up/dir");
            vec![Arc::clone(media.insert(Arc::new(made)))]
        },
        |_, deps| {
            deps.limits.max_upload_bytes = 10;
            change(deps);
        },
    );
    let media = media.unwrap();
    Uploads { test, media }
}

fn request(target: &str, data: ByteSource, conflict: UploadConflict) -> UploadRequest {
    UploadRequest {
        dir: test_path("/media/up"),
        name: name(target),
        data,
        conflict,
        signal: None,
        expected_bytes: None,
    }
}

impl Uploads {
    fn upload(&self, request: UploadRequest) -> Result<Entry, DomainError> {
        let upload = &self.test.use_cases.upload_file;
        self.test.run(upload.execute(&self.test.owner, request))
    }

    fn names(&self) -> Vec<String> {
        self.test.names(&self.media, "/media/up")
    }

    fn text(&self, path: &str) -> String {
        self.media.read_text(path).unwrap()
    }
}

#[test]
fn refuses_a_name_the_root_cannot_store_before_writing_anything() {
    let uploads = setup(Some(WINDOWS_NAMES), |_| {});
    let data = bytes(&["x"]);
    let refused = uploads.upload(request("COM0.txt", data, UploadConflict::Fail));
    let refused = refused.unwrap_err();
    assert_eq!(refused.code, DomainErrorCode::InvalidName);
    assert_eq!(detail(&refused, "path"), r#""/media/up/COM0.txt""#);
    assert_eq!(detail(&refused, "problem"), r#""reservedName""#);
    assert_eq!(detail(&refused, "suggestedName"), r#""_COM0.txt""#);
    assert_eq!(uploads.names(), ["a.txt", "dir"]);
}

#[test]
fn writes_a_new_file_and_answers_its_entry() {
    let uploads = setup(None, |_| {});
    let data = bytes(&["he", "llo"]);
    let entry = uploads.upload(request("b.txt", data, UploadConflict::Fail));
    let entry = entry.unwrap();
    assert_eq!(
        (entry.path.name(), entry.size),
        (Some(&name("b.txt")), Some(5))
    );
    assert_eq!(uploads.text("/up/b.txt"), "hello");
}

#[test]
fn handles_an_existing_name_as_asked_and_never_replaces_a_folder() {
    let uploads = setup(None, |_| {});
    let upload = |target, conflict| uploads.upload(request(target, bytes(&["new"]), conflict));
    let failed = upload("a.txt", UploadConflict::Fail);
    assert_eq!(code(failed), DomainErrorCode::AlreadyExists);
    let renamed = upload("a.txt", UploadConflict::Rename).unwrap();
    assert_eq!(renamed.path.name(), Some(&name("a (2).txt")));
    upload("a.txt", UploadConflict::Overwrite).unwrap();
    assert_eq!(uploads.text("/up/a.txt"), "new");
    let folder = upload("dir", UploadConflict::Overwrite);
    assert_eq!(code(folder), DomainErrorCode::AlreadyExists);
}

#[test]
fn refuses_a_file_over_the_limit_and_leaves_nothing_behind() {
    let uploads = setup(None, |_| {});
    let data = bytes(&["123456", "789012"]);
    let result = uploads.upload(request("big.bin", data, UploadConflict::Fail));
    let error = result.unwrap_err();
    assert_eq!(error.code, DomainErrorCode::ValidationError);
    assert_eq!(detail(&error, "reason"), r#""tooLarge""#);
    assert_eq!(uploads.names(), ["a.txt", "dir"]);
}

#[test]
fn refuses_an_announced_size_over_the_limit_before_reading_a_byte() {
    let uploads = setup(None, |_| {});
    let read = Arc::new(AtomicBool::new(false));
    let seen = Arc::clone(&read);
    let watched = stream::once(future::lazy(move |_| {
        seen.store(true, Ordering::SeqCst);
        Ok("x".into())
    }));
    let result = uploads.upload(UploadRequest {
        expected_bytes: Some(11),
        ..request("big.bin", watched.boxed(), UploadConflict::Fail)
    });
    let error = result.unwrap_err();
    assert_eq!(detail(&error, "reason"), r#""tooLarge""#);
    assert_eq!(detail(&error, "maxBytes"), "10");
    assert!(!read.load(Ordering::SeqCst));
    assert_eq!(uploads.names(), ["a.txt", "dir"]);
}

#[test]
fn refuses_bytes_that_run_past_or_end_short_of_the_announced_size() {
    let uploads = setup(None, |_| {});
    let upload = |parts: &[&'static str]| {
        uploads.upload(UploadRequest {
            expected_bytes: Some(4),
            ..request("f.bin", bytes(parts), UploadConflict::Fail)
        })
    };
    for parts in [&["1234", "56"][..], &["12"]] {
        let error = upload(parts).unwrap_err();
        assert_eq!(error.code, DomainErrorCode::ValidationError);
        assert_eq!(detail(&error, "reason"), r#""sizeMismatch""#);
        assert_eq!(detail(&error, "expectedBytes"), "4");
    }
    assert_eq!(uploads.names(), ["a.txt", "dir"]);
    upload(&["12", "34"]).unwrap();
    assert_eq!(uploads.text("/up/f.bin"), "1234");
}

#[test]
fn checks_write_access_for_the_final_name_also_a_renamed_one() {
    let uploads = setup(None, |deps| {
        deps.access = Arc::new(Refusing(|_, path| path.ends_with("(2).txt")));
    });
    let result = uploads.upload(request("a.txt", bytes(&["x"]), UploadConflict::Rename));
    assert_eq!(code(result), DomainErrorCode::PermissionDenied);
    assert_eq!(uploads.names(), ["a.txt", "dir"]);
}

#[test]
fn moves_a_renamed_upload_to_the_next_free_number_when_its_name_is_taken_meanwhile() {
    let uploads = setup(None, |_| {});
    let media = Arc::clone(&uploads.media);
    // Another client creates the numbered name while these bytes are still streaming.
    let taking = stream::once(future::lazy(move |_| {
        media.seed_file("/up/a (2).txt", "other");
        Ok("".into())
    }));
    let racing = bytes(&["new"]).chain(taking).boxed();
    let entry = uploads.upload(request("a.txt", racing, UploadConflict::Rename));
    assert_eq!(entry.unwrap().path.name(), Some(&name("a (3).txt")));
    assert_eq!(uploads.text("/up/a (3).txt"), "new");
    assert_eq!(uploads.text("/up/a (2).txt"), "other");
    assert_eq!(uploads.names(), ["a (2).txt", "a (3).txt", "a.txt", "dir"]);
}

/// Bytes that end only after `act`.
fn then(act: impl FnOnce() + Send + 'static) -> ByteSource {
    let last = stream::once(future::lazy(move |_| {
        act();
        Ok("".into())
    }));
    bytes(&["new"]).chain(last).boxed()
}

#[test]
fn removes_its_temporary_file_when_the_name_is_taken_meanwhile() {
    let uploads = setup(None, |_| {});
    let media = Arc::clone(&uploads.media);
    media.seed_file("/up/.fdash-upload-other", "of another upload");
    let taking = then(move || {
        media.seed_file("/up/b.txt", "other");
    });
    let result = uploads.upload(request("b.txt", taking, UploadConflict::Fail));
    assert_eq!(code(result), DomainErrorCode::AlreadyExists);
    assert_eq!(uploads.text("/up/b.txt"), "other");
    let kept = [".fdash-upload-other", "a.txt", "b.txt", "dir"];
    assert_eq!(uploads.names(), kept);
}

#[test]
fn removes_its_temporary_file_when_the_target_becomes_a_folder() {
    let uploads = setup(None, |_| {});
    let media = Arc::clone(&uploads.media);
    let replacing = then(move || {
        media.seed_dir("/up/b.txt");
    });
    let result = uploads.upload(request("b.txt", replacing, UploadConflict::Overwrite));
    assert_eq!(code(result), DomainErrorCode::AlreadyExists);
    assert_eq!(uploads.names(), ["a.txt", "b.txt", "dir"]);
}

#[test]
fn removes_its_temporary_file_when_the_next_free_name_is_refused() {
    let uploads = setup(None, |deps| {
        deps.access = Arc::new(Refusing(|_, path| path.ends_with("(3).txt")));
    });
    let media = Arc::clone(&uploads.media);
    let taking = then(move || {
        media.seed_file("/up/a (2).txt", "other");
    });
    let result = uploads.upload(request("a.txt", taking, UploadConflict::Rename));
    assert_eq!(code(result), DomainErrorCode::PermissionDenied);
    assert_eq!(uploads.names(), ["a (2).txt", "a.txt", "dir"]);
}

/// Another client takes every numbered name as soon as it is asked for.
#[derive(Debug)]
struct Taking(Arc<Mutex<Option<Arc<InMemoryVfs>>>>);

#[async_trait]
impl AccessPolicy for Taking {
    async fn check(
        &self,
        _: &UserIdentity,
        _: AccessAction,
        resource: AccessResource,
    ) -> Result<(), DomainError> {
        if let (AccessResource::Path(path), Some(media)) = (resource, &*self.0.lock().unwrap())
            && path.to_string().ends_with(").txt")
        {
            let name = path.name().unwrap();
            media.seed_file(&format!("/up/{name}"), "other");
        }
        Ok(())
    }
}

#[test]
fn removes_its_temporary_file_when_every_free_name_is_taken_again() {
    let taker = Arc::default();
    let policy = Taking(Arc::clone(&taker));
    let uploads = setup(None, |deps| deps.access = Arc::new(policy));
    *taker.lock().unwrap() = Some(Arc::clone(&uploads.media));
    let result = uploads.upload(request("a.txt", bytes(&["new"]), UploadConflict::Rename));
    assert_eq!(code(result), DomainErrorCode::AlreadyExists);
    let names = uploads.names();
    let is_temporary = |name: &String| name.starts_with(".fdash-upload-");
    assert!(
        names.len() > 20 && !names.iter().any(is_temporary),
        "{names:?}"
    );
}

#[test]
fn removes_stale_temporary_files_of_cut_off_uploads_from_the_folder_and_nothing_else() {
    let uploads = setup(None, |_| {});
    let old = uploads.test.core.clock.now() - HOUR_MS - 1;
    let media = &uploads.media;
    media
        .seed_file_at("/up/.fdash-upload-crashed", "half", old)
        .seed_file("/up/.fdash-upload-recent", "half")
        .seed_file_at("/up/.fdash-upload-a.txt", "mine", old)
        .seed_dir("/up/.fdash-upload-dir");
    let data = bytes(&["b"]);
    uploads
        .upload(request("b.txt", data, UploadConflict::Fail))
        .unwrap();
    let kept = [
        ".fdash-upload-a.txt",
        ".fdash-upload-dir",
        ".fdash-upload-recent",
        "a.txt",
        "b.txt",
        "dir",
    ];
    assert_eq!(uploads.names(), kept);
}

#[test]
fn finds_a_stale_temporary_file_on_a_later_page_of_the_listing_of_the_folder() {
    let uploads = setup_on(|media| media.with_page_size(2), |_| {});
    let old = uploads.test.core.clock.now() - HOUR_MS - 1;
    let media = &uploads.media;
    media
        .seed_file("/up/.a", "x")
        .seed_file("/up/.b", "x")
        .seed_file_at("/up/.fdash-upload-crashed", "half", old);
    let data = bytes(&["b"]);
    uploads
        .upload(request("b.txt", data, UploadConflict::Fail))
        .unwrap();
    assert!(media.read_text("/up/.fdash-upload-crashed").is_none());
}
