//! The personal settings in JSON files.

use fdash_adapters::server::JsonUserSettingsRepository;
use fdash_application::ports::UserSettingsRepository;
use fdash_application::{Revisioned, SettingsDocument};
use fdash_domain::{DomainError, DomainErrorCode, UserId};
use fdash_json::Json;
use futures_util::future::join;

use crate::folder::{ConfigFolder, code, detail, settings};
use crate::run;

const FILE: &str = "users/owner/settings.json";

/// What the Node core stored for the defaults in version 1, without the braces around it, but with another
/// theme and key.
const VERSION_1: &str = concat!(
    r#""theme":"dark","dateFormat":"locale","sizeFormat":"binary","keymap":{"view.refresh":["F9"]},"#,
    r#""defaultConflictPolicy":"ask","newTabLocation":"home","defaultViewMode":"details","#,
    r#""defaultSort":{"key":"name","dir":"asc"},"showHidden":false"#
);

type Stored = Result<Revisioned<SettingsDocument>, DomainError>;

struct Setup {
    folder: ConfigFolder,
    repository: JsonUserSettingsRepository,
}

impl Setup {
    fn new() -> Self {
        let folder = ConfigFolder::new();
        let repository = JsonUserSettingsRepository::new(folder.path());
        Self { folder, repository }
    }

    /// Settings stored in an older version.
    fn stored(version: u32, revision: u32, settings: &str) -> Self {
        let test = Self::new();
        let start = format!(r#""schemaVersion":{version},"revision":{revision}"#);
        let content = format!(r#"{{{start},"settings":{{{settings}}}}}"#);
        test.folder.write(FILE, &content);
        test
    }

    fn save(&self, settings: SettingsDocument, base: u64) -> Stored {
        run(self.repository.save(&UserId::owner(), settings, base))
    }

    fn get(&self) -> Stored {
        run(self.repository.get(&UserId::owner()))
    }

    /// The settings as another start reads them.
    fn reread(&self) -> Revisioned<SettingsDocument> {
        let repository = JsonUserSettingsRepository::new(self.folder.path());
        run(repository.get(&UserId::owner())).unwrap()
    }
}

fn theme(theme: &str) -> SettingsDocument {
    settings(&format!(r#"{{"theme":"{theme}"}}"#), "{}")
}

#[test]
fn it_answers_revision_0_before_anything_is_stored() {
    assert_eq!(Setup::new().get(), Ok(Revisioned::default()));
}

#[test]
fn it_answers_nothing_chosen_as_an_empty_document() {
    let test = Setup::new();
    assert_eq!(test.get().unwrap().value, settings("{}", "{}"));
    assert!(!test.folder.exists(FILE));
}

#[test]
fn a_change_is_stored_with_the_next_revision_and_read_back_after_a_restart() {
    let test = Setup::new();
    let values = r#"{"showHidden":true,"homeFolder":{"rootId":"media","segments":["Movies"]}}"#;
    let phone = r#"{"density":"comfortable","thumbnails.shown":false}"#;
    let saved = test.save(settings(values, phone), 0).unwrap();
    assert_eq!(saved.revision, 1);
    assert_eq!(saved.value, settings(values, phone));
    assert_eq!(test.reread(), saved);
    let sets = format!(r#""values":{values},"sets":{{"phone":{phone}}}"#);
    let stored = format!(r#"{{"schemaVersion":4,"revision":1,{sets}}}"#);
    assert_eq!(test.folder.json(FILE), stored);
    assert_eq!(test.folder.names("users/owner"), ["settings.json"]);
}

#[test]
fn stored_lists_beyond_the_request_limits_are_read() {
    let ids = (0..250).map(|index| format!("plugin.p.{}{index}", "x".repeat(210)));
    let ids: Vec<String> = ids.collect();
    let list = format!(r#"["{}"]"#, ids.join(r#"",""#));
    let action_bar = format!(r#"{{"browsing":{list},"selection":[]}}"#);
    let content = format!(r#"{VERSION_1},"actionBar":{action_bar}"#);
    let test = Setup::stored(2, 3, &content);
    let read = test.get().unwrap().value.values;
    assert_eq!(read.get("actionBar").map(Json::to_text), Some(action_bar));
}

#[test]
fn an_older_file_keeps_what_was_chosen_and_nothing_of_the_defaults() {
    let version_2 = format!(r#"{VERSION_1},"actionBar":{{"browsing":[],"selection":[]}}"#);
    let version_3 = format!(r#"{version_2},"defaultViewers":{{}}"#);
    let chosen = r#"{"theme":"dark","keymap":{"view.refresh":["F9"]}}"#;
    for (version, content) in [(1, VERSION_1), (2, &version_2), (3, &version_3)] {
        let test = Setup::stored(version, 4, content);
        let read = test.get().unwrap();
        assert_eq!((read.value, read.revision), (settings(chosen, "{}"), 4));
        // Only a change writes the current version.
        let version = format!(r#"{{"schemaVersion":{version},"#);
        assert!(test.folder.json(FILE).starts_with(&version));
        test.save(theme("light"), 4).unwrap();
        let stored = r#"{"schemaVersion":4,"revision":5,"values":{"theme":"light"},"sets":{}}"#;
        assert_eq!(test.folder.json(FILE), stored);
    }
}

#[test]
fn an_older_file_keeps_its_home_folder() {
    let home = r#""homeFolder":{"rootId":"media","segments":["Movies",{"bytes":"Yv8="}]}"#;
    let test = Setup::stored(3, 1, &format!("{VERSION_1},{home}"));
    let values = format!(r#"{{"theme":"dark","keymap":{{"view.refresh":["F9"]}},{home}}}"#);
    assert_eq!(test.get().unwrap().value, settings(&values, "{}"));
}

#[test]
fn a_file_of_which_the_content_is_no_settings_is_refused() {
    let contents = [
        r#"{"schemaVersion":3,"revision":1}"#,
        r#"{"schemaVersion":3,"revision":1,"settings":{"theme":"sepia"}}"#,
        r#"{"schemaVersion":4,"revision":1,"values":{}}"#,
        r#"{"schemaVersion":4,"revision":1,"values":{"showHidden":"yes"},"sets":{}}"#,
        r#"{"schemaVersion":4,"revision":1,"values":{},"sets":{"phone":{"theme":"sepia"}}}"#,
    ];
    for content in contents {
        let test = Setup::new();
        test.folder.write(FILE, content);
        assert_eq!(
            code(&test.get()),
            Some(DomainErrorCode::IoError),
            "{content}"
        );
        assert!(test.save(theme("dark"), 1).is_err());
        assert_eq!(test.folder.read(FILE), content);
    }
}

#[test]
fn a_change_based_on_an_old_revision_is_refused_and_writes_nothing() {
    let test = Setup::new();
    test.save(theme("dark"), 0).unwrap();
    let stale = test.save(theme("light"), 0);
    assert_eq!(code(&stale), Some(DomainErrorCode::Conflict));
    assert_eq!(detail(&stale, "currentRevision"), "1");
    assert_eq!(test.get().unwrap().value, theme("dark"));
}

#[test]
fn one_of_two_concurrent_changes_of_the_same_revision_wins() {
    let test = Setup::new();
    let owner = UserId::owner();
    let both = join(
        test.repository.save(&owner, theme("dark"), 0),
        test.repository.save(&owner, theme("light"), 0),
    );
    let (first, second) = run(both);
    assert_ne!(first.is_ok(), second.is_ok());
    assert_eq!(test.get().unwrap().revision, 1);
}

#[test]
fn an_unreadable_file_is_reported_and_not_replaced() {
    let test = Setup::new();
    test.folder.write(FILE, "{ not json");
    let read = test.get();
    assert_eq!(code(&read), Some(DomainErrorCode::IoError));
    assert_eq!(detail(&read, "file"), format!(r#""{FILE}""#));
    assert!(test.save(theme("dark"), 0).is_err());
    assert_eq!(test.folder.read(FILE), "{ not json");
}

#[test]
fn a_start_checks_every_file_and_names_the_invalid_one() {
    let test = Setup::new();
    assert_eq!(run(test.repository.verify_all()), Ok(()));
    test.save(theme("dark"), 0).unwrap();
    assert_eq!(run(test.repository.verify_all()), Ok(()));
    test.folder.write("users/guest/settings.json", "{ not json");
    let verified = run(test.repository.verify_all());
    assert_eq!(code(&verified), Some(DomainErrorCode::IoError));
    assert_eq!(detail(&verified, "file"), r#""users/guest/settings.json""#);
}

#[test]
fn an_unusable_users_folder_is_an_error_of_the_start() {
    let test = Setup::new();
    test.folder.write("users", "not a folder");
    let verified = run(test.repository.verify_all());
    assert_eq!(code(&verified), Some(DomainErrorCode::IoError));
    assert_eq!(detail(&verified, "file"), r#""users""#);
    assert_eq!(detail(&verified, "reason"), r#""ENOTDIR""#);
}

#[test]
fn a_failed_write_is_reported_without_the_os_path() {
    let test = Setup::new();
    // The temporary file of the first write already exists, so creating it fails.
    let temporary = format!("users/owner/.settings.json.{}-1.tmp", std::process::id());
    test.folder.write(&temporary, "");
    let update = test.save(theme("dark"), 0);
    assert_eq!(code(&update), Some(DomainErrorCode::IoError));
    assert_eq!(detail(&update, "reason"), r#""EEXIST""#);
    let folder = test.folder.path().file_name().unwrap().to_str().unwrap();
    assert!(!format!("{update:?}").contains(folder));
}

#[test]
fn a_file_that_cannot_be_read_at_all_is_reported_every_time() {
    let test = Setup::new();
    test.folder.write(&format!("{FILE}/inside"), "");
    let update = test.save(theme("dark"), 0);
    assert_eq!(code(&update), Some(DomainErrorCode::IoError));
    assert_eq!(detail(&update, "reason"), r#""EISDIR""#);
    let folder = test.folder.path().file_name().unwrap().to_str().unwrap();
    assert!(!format!("{update:?}").contains(folder));
    assert!(test.get().is_err());
}

#[test]
fn a_file_of_a_newer_fdash_is_refused() {
    let test = Setup::new();
    let newer = r#"{"schemaVersion":9,"revision":1,"settings":{}}"#;
    test.folder.write(FILE, newer);
    assert_eq!(code(&test.get()), Some(DomainErrorCode::IoError));
}
