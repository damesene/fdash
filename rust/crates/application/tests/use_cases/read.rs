//! Counterpart of `read-use-cases.test.ts`, of the use cases ported so far.

use fdash_application::testing::{FixedAccessPolicy, TestCore, test_path};
use fdash_domain::{DomainErrorCode, EntryKind, UserIdentity};

#[test]
fn reads_an_item_and_its_root_when_the_policy_allows_it() {
    let core = TestCore::new(FixedAccessPolicy::allow());
    let (use_cases, owner) = (core.use_cases(), UserIdentity::owner());
    let file = test_path("/media/docs/a.txt");
    let entry = core.run(use_cases.stat_entry.execute(&owner, &file));
    let entry = entry.unwrap();
    assert_eq!((entry.kind, entry.size), (EntryKind::File, Some(1)));
    let root = core.run(use_cases.get_root.execute(&owner, &file)).unwrap();
    assert_eq!(root.path, test_path("/media"));
}

#[test]
fn answers_not_found_for_what_is_not_there() {
    let core = TestCore::new(FixedAccessPolicy::allow());
    let (use_cases, owner) = (core.use_cases(), UserIdentity::owner());
    let missing = test_path("/media/missing");
    let entry = core.run(use_cases.stat_entry.execute(&owner, &missing));
    assert_eq!(entry.unwrap_err().code, DomainErrorCode::NotFound);
    let unknown = test_path("/unknown");
    let root = core.run(use_cases.get_root.execute(&owner, &unknown));
    assert_eq!(root.unwrap_err().code, DomainErrorCode::NotFound);
}

#[test]
fn reads_nothing_without_the_policy() {
    let core = TestCore::new(FixedAccessPolicy::deny());
    let (use_cases, owner) = (core.use_cases(), UserIdentity::owner());
    let file = test_path("/media/docs/a.txt");
    let entry = core.run(use_cases.stat_entry.execute(&owner, &file));
    assert_eq!(entry.unwrap_err().code, DomainErrorCode::PermissionDenied);
    let root = core.run(use_cases.get_root.execute(&owner, &file));
    assert_eq!(root.unwrap_err().code, DomainErrorCode::PermissionDenied);
    assert_eq!(core.access.checks.len(), 2);
}
