//! Counterpart of `packages/adapters-node/src/storage/json-user-settings-repository.test.ts`.

use fdash_adapters::server::JsonUserSettingsRepository;
use fdash_application::ports::UserSettingsRepository;
use fdash_application::{
    ActionBarOrder, HomeFolderChange, Revisioned, Theme, UserSettings, UserSettingsPatch,
};
use fdash_domain::{DomainError, DomainErrorCode, UserId, VfsPath};
use fdash_json::WireText;
use futures_util::future::join;

use crate::folder::{ConfigFolder, code, detail};
use crate::run;

const FILE: &str = "users/owner/settings.json";

/// What the Node core stored for the defaults in version 1, without the braces around it.
const VERSION_1: &str = concat!(
    r#""theme":"dark","dateFormat":"locale","sizeFormat":"binary","keymap":{"view.refresh":["F9"]},"#,
    r#""defaultConflictPolicy":"ask","newTabLocation":"home","defaultViewMode":"details","#,
    r#""defaultSort":{"key":"name","dir":"asc"},"showHidden":false"#
);

type Stored = Result<Revisioned<UserSettings>, DomainError>;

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

    fn update(&self, patch: &UserSettingsPatch, base: u64) -> Stored {
        run(self.repository.update(&UserId::owner(), patch, base))
    }

    fn get(&self) -> Stored {
        run(self.repository.get(&UserId::owner()))
    }

    /// The settings as another start reads them.
    fn reread(&self) -> Revisioned<UserSettings> {
        let repository = JsonUserSettingsRepository::new(self.folder.path());
        run(repository.get(&UserId::owner())).unwrap()
    }
}

fn theme(theme: Theme) -> UserSettingsPatch {
    UserSettingsPatch {
        theme: Some(theme),
        ..UserSettingsPatch::default()
    }
}

fn shown_with_home(home: &VfsPath) -> UserSettingsPatch {
    UserSettingsPatch {
        show_hidden: Some(true),
        home_folder: HomeFolderChange::Set(home.clone()),
        ..UserSettingsPatch::default()
    }
}

#[test]
fn it_answers_defaults_at_revision_0_before_anything_is_stored() {
    assert_eq!(Setup::new().get(), Ok(Revisioned::default()));
}

#[test]
fn a_change_is_stored_with_the_next_revision_and_read_back_after_a_restart() {
    let test = Setup::new();
    let home = VfsPath::parse_text("/media/Movies").unwrap();
    let saved = test.update(&shown_with_home(&home), 0).unwrap();
    assert_eq!(saved.revision, 1);
    assert_eq!(saved.value.home_folder, Some(home));
    assert!(saved.value.show_hidden);
    assert_eq!(test.reread(), saved);
    let stored = test.folder.json(FILE);
    let start = r#"{"schemaVersion":3,"revision":1,"settings":{"#;
    assert!(stored.starts_with(start), "{stored}");
    let home = r#""homeFolder":{"rootId":"media","segments":["Movies"]}"#;
    assert!(stored.contains(home), "{stored}");
    assert_eq!(test.folder.names("users/owner"), ["settings.json"]);
}

#[test]
fn a_removed_home_folder_leaves_the_other_settings() {
    let test = Setup::new();
    let home = VfsPath::parse_text("/media/Movies").unwrap();
    test.update(&shown_with_home(&home), 0).unwrap();
    let remove = UserSettingsPatch {
        home_folder: HomeFolderChange::Remove,
        ..UserSettingsPatch::default()
    };
    assert_eq!(test.update(&remove, 1).unwrap().value.home_folder, None);
    let reread = test.reread().value;
    assert_eq!((reread.home_folder, reread.show_hidden), (None, true));
    assert!(!test.folder.json(FILE).contains("homeFolder"));
}

#[test]
fn the_action_bar_order_is_stored_and_read_back() {
    let test = Setup::new();
    let action_bar = ActionBarOrder {
        browsing: vec!["view.refresh".into(), "folder.create".into()],
        selection: vec!["entry.delete".into()],
    };
    let patch = UserSettingsPatch {
        action_bar: Some(action_bar.clone()),
        ..UserSettingsPatch::default()
    };
    test.update(&patch, 0).unwrap();
    assert_eq!(test.reread().value.action_bar, action_bar);
}

#[test]
fn stored_lists_beyond_the_request_limits_are_read() {
    let test = Setup::new();
    let ids = (0..250).map(|index| format!("plugin.p.{}{index}", "x".repeat(210)));
    let ids: Vec<String> = ids.collect();
    let list = format!(r#"["{}"]"#, ids.join(r#"",""#));
    let action_bar = format!(r#""actionBar":{{"browsing":{list},"selection":[]}}"#);
    let settings = format!("{{{VERSION_1},{action_bar}}}");
    let content = format!(r#"{{"schemaVersion":2,"revision":3,"settings":{settings}}}"#);
    test.folder.write(FILE, &content);
    let ids: Vec<WireText> = ids.into_iter().map(WireText::from).collect();
    assert_eq!(test.get().unwrap().value.action_bar.browsing, ids);
}

#[test]
fn a_version_1_file_keeps_its_settings_and_gets_the_default_action_bar() {
    let test = Setup::new();
    let content = format!(r#"{{"schemaVersion":1,"revision":4,"settings":{{{VERSION_1}}}}}"#);
    test.folder.write(FILE, &content);
    let expected = UserSettings {
        theme: Theme::Dark,
        keymap: [("view.refresh", vec!["F9".into()])].into_iter().collect(),
        ..UserSettings::default()
    };
    let read = test.get().unwrap();
    assert_eq!((&read.value, read.revision), (&expected, 4));

    // The next change writes the current version.
    let show = UserSettingsPatch {
        show_hidden: Some(true),
        ..UserSettingsPatch::default()
    };
    test.update(&show, 4).unwrap();
    let stored = test.folder.json(FILE);
    let start = r#"{"schemaVersion":3,"revision":5,"settings":{"theme":"dark","#;
    assert!(stored.starts_with(start), "{stored}");
    let action_bar = r#""actionBar":{"browsing":[],"selection":[]}"#;
    assert!(stored.contains(action_bar), "{stored}");
}

#[test]
fn a_change_based_on_an_old_revision_is_refused_and_writes_nothing() {
    let test = Setup::new();
    test.update(&theme(Theme::Dark), 0).unwrap();
    let stale = test.update(&theme(Theme::Light), 0);
    assert_eq!(code(&stale), Some(DomainErrorCode::Conflict));
    assert_eq!(detail(&stale, "currentRevision"), "1");
    assert_eq!(test.get().unwrap().value.theme, Theme::Dark);
}

#[test]
fn one_of_two_concurrent_changes_of_the_same_revision_wins() {
    let test = Setup::new();
    let owner = UserId::owner();
    let (dark, light) = (theme(Theme::Dark), theme(Theme::Light));
    let both = join(
        test.repository.update(&owner, &dark, 0),
        test.repository.update(&owner, &light, 0),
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
    assert!(test.update(&theme(Theme::Dark), 0).is_err());
    assert_eq!(test.folder.read(FILE), "{ not json");
}

#[test]
fn a_start_checks_every_file_and_names_the_invalid_one() {
    let test = Setup::new();
    assert_eq!(run(test.repository.verify_all()), Ok(()));
    test.update(&theme(Theme::Dark), 0).unwrap();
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
    let update = test.update(&theme(Theme::Dark), 0);
    assert_eq!(code(&update), Some(DomainErrorCode::IoError));
    assert_eq!(detail(&update, "reason"), r#""EEXIST""#);
    let folder = test.folder.path().file_name().unwrap().to_str().unwrap();
    assert!(!format!("{update:?}").contains(folder));
}

#[test]
fn a_file_that_cannot_be_read_at_all_is_reported_every_time() {
    let test = Setup::new();
    test.folder.write(&format!("{FILE}/inside"), "");
    let update = test.update(&theme(Theme::Dark), 0);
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
