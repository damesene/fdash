//! Counterpart of `user-data-store.test.ts`.

use fdash_application::ports::{UserDataItem, UserDataKey, UserDataShape};
use fdash_application::testing::{FixedAccessPolicy, InMemoryUserDataStore, Recording, TestCore};
use fdash_application::use_cases::{UseCases, UserDataContent};
use fdash_application::{CoreEvent, Revisioned};
use fdash_domain::{DomainError, DomainErrorCode, UserIdentity};
use fdash_json::Json;

use super::plugin_core::{code, guest};

struct Setup {
    core: TestCore,
    use_cases: UseCases,
    owner: UserIdentity,
}

/// The document `notes` and the collection `sets` of at most one item.
fn setup() -> Setup {
    let key = |key: &str, shape, max_items| UserDataKey {
        key: key.to_owned(),
        shape,
        max_items,
    };
    let keys = vec![
        key("notes", UserDataShape::Document, None),
        key("sets", UserDataShape::Collection, Some(1)),
    ];
    let mut core = TestCore::new(FixedAccessPolicy::allow());
    core.user_data = InMemoryUserDataStore::new(keys).into();
    core.clock.set(1000);
    Setup {
        use_cases: core.use_cases(),
        core,
        owner: UserIdentity::owner(),
    }
}

impl Setup {
    fn read(&self, user: &UserIdentity, key: &str) -> Result<UserDataContent, DomainError> {
        self.core
            .run(self.use_cases.get_user_data.execute(user, key))
    }

    fn save(&self, id: &str, value: u32, base: Option<u64>) -> Result<UserDataItem, DomainError> {
        let save = &self.use_cases.save_user_data_item;
        let saved = save.execute(&self.owner, "sets", id, value.into(), base);
        self.core.run(saved)
    }

    fn delete(&self, user: &UserIdentity, id: &str, base: u64) -> Result<(), DomainError> {
        let delete = &self.use_cases.delete_user_data_item;
        self.core.run(delete.execute(user, "sets", id, base))
    }

    fn events(&self) -> &Recording<CoreEvent> {
        &self.core.events.events
    }

    fn changed(&self, key: &str, id: Option<&str>, revision: Option<u64>) -> CoreEvent {
        CoreEvent::UserDataChanged {
            user_id: self.owner.id.clone(),
            key: key.to_owned(),
            id: id.map(str::to_owned),
            revision,
        }
    }
}

fn detail<T>(result: &Result<T, DomainError>, name: &str) -> Option<Json> {
    result.as_ref().err()?.details.as_ref()?.get(name).cloned()
}

#[test]
fn stores_a_document_by_revision_and_user_and_announces_it() {
    let test = setup();
    let revision_of = |user: &UserIdentity| match test.read(user, "notes") {
        Ok(UserDataContent::Document(Revisioned { revision, .. })) => revision,
        other => panic!("not a document: {other:?}"),
    };
    assert_eq!(revision_of(&test.owner), 0);
    let save = |text: &str| {
        let save = &test.use_cases.save_user_document;
        let value = Json::List(vec![text.into()]);
        test.core.run(save.execute(&test.owner, "notes", value, 0))
    };
    assert_eq!(save("a").unwrap().revision, 1);
    let stale = save("b");
    assert_eq!(code(&stale), Some(DomainErrorCode::Conflict));
    assert_eq!(detail(&stale, "currentRevision"), Some(1.into()));
    assert_eq!(revision_of(&guest()), 0);
    assert_eq!(test.events().all(), [test.changed("notes", None, Some(1))]);
}

#[test]
fn stores_items_with_the_time_enforces_the_limit_and_announces_deletions() {
    let test = setup();
    let saved = test.save("a", 1, None).unwrap();
    let expected = UserDataItem {
        id: "a".to_owned(),
        revision: 1,
        updated_at: 1000,
        value: 1.into(),
    };
    assert_eq!(saved, expected);
    let second = test.save("b", 2, None);
    assert_eq!(detail(&second, "limit"), Some(1.into()));
    test.delete(&test.owner, "a", 1).unwrap();
    let deleted = test.changed("sets", Some("a"), None);
    assert_eq!(test.events().all().last(), Some(&deleted));
}

#[test]
fn replaces_items_by_revision_and_keeps_users_apart() {
    let test = setup();
    test.save("a", 1, None).unwrap();
    let again = test.save("a", 1, None);
    assert_eq!(code(&again), Some(DomainErrorCode::Conflict));
    assert_eq!(detail(&again, "currentRevision"), Some(1.into()));
    let replaced = test.save("a", 2, Some(1)).unwrap();
    assert_eq!((replaced.revision, replaced.value), (2, 2.into()));
    let stale = test.delete(&test.owner, "a", 1);
    assert_eq!(code(&stale), Some(DomainErrorCode::Conflict));
    let items = test.read(&guest(), "sets").unwrap();
    assert_eq!(items, UserDataContent::Collection(Vec::new()));
    let foreign = test.delete(&guest(), "a", 2);
    assert_eq!(code(&foreign), Some(DomainErrorCode::NotFound));
    assert_eq!(test.events().len(), 2);
}

#[test]
fn refuses_unknown_keys_and_the_wrong_shape() {
    let test = setup();
    let unknown = test.read(&test.owner, "other");
    assert_eq!(code(&unknown), Some(DomainErrorCode::NotFound));
    let save = &test.use_cases.save_user_document;
    let wrong = test
        .core
        .run(save.execute(&test.owner, "sets", Json::Null, 0));
    assert_eq!(code(&wrong), Some(DomainErrorCode::ValidationError));
}
