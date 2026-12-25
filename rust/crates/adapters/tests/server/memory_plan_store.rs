//! Pending plans: owners, expiry and limits.

use std::sync::Arc;

use fdash_adapters::server::{MemoryPlanStore, MemoryPlanStoreOptions, estimate_plan_bytes};
use fdash_application::ports::{PlanStore, StoredPlan};
use fdash_application::testing::FakeClock;
use fdash_domain::{
    ConflictPolicy, DomainError, DomainErrorCode, FileContent, Operation, Plan, PlanId, PlanOrigin,
    UserId, VfsPath,
};

use crate::folder::code;
use crate::run;

/// A plan that deletes a file, or writes one of `content_bytes`.
fn plan(id: &str, content_bytes: usize) -> Arc<Plan> {
    let path = |text| VfsPath::parse_text(text).unwrap();
    let operation = match content_bytes {
        0 => Operation::Delete {
            path: path("/media/a"),
        },
        size => Operation::WriteFile {
            path: path("/media/a.nfo"),
            content: FileContent::new(vec![0; size]),
        },
    };
    Arc::new(Plan {
        id: PlanId::parse(id).unwrap(),
        title: id.into(),
        origin: PlanOrigin::Core,
        operations: vec![operation],
        conflict_policy: ConflictPolicy::Ask,
    })
}

struct Setup {
    store: MemoryPlanStore,
    clock: Arc<FakeClock>,
    alice: UserId,
    bob: UserId,
}

impl Setup {
    fn new(max_per_user: usize, max_total_bytes: usize) -> Self {
        let clock = Arc::new(FakeClock::new(1_000));
        let options = MemoryPlanStoreOptions {
            clock: clock.clone(),
            ttl_ms: 100,
            max_per_user,
            max_total_bytes,
        };
        Self {
            store: MemoryPlanStore::new(options),
            clock,
            alice: UserId::parse("alice").unwrap(),
            bob: UserId::parse("bob").unwrap(),
        }
    }

    fn put(&self, id: &str, content_bytes: usize, owner: &UserId) -> StoredPlan {
        run(self.store.put(plan(id, content_bytes), owner))
    }

    fn get(&self, id: &str, owner: &UserId) -> Result<StoredPlan, DomainError> {
        run(self.store.get(&PlanId::parse(id).unwrap(), owner))
    }

    fn has(&self, id: &str, owner: &UserId) -> bool {
        self.get(id, owner).is_ok()
    }

    fn delete(&self, id: &str, owner: &UserId) {
        run(self.store.delete(&PlanId::parse(id).unwrap(), owner));
    }
}

#[test]
fn a_plan_is_shown_only_to_its_owner_and_expires_after_the_last_access() {
    let test = Setup::new(10, 1_000_000);
    let (alice, bob) = (&test.alice, &test.bob);
    assert_eq!(test.put("p1", 0, alice).expires_at, 1_100);
    assert!(!test.has("p1", bob));
    test.clock.advance(90);
    assert_eq!(test.get("p1", alice).unwrap().expires_at, 1_190);
    test.clock.advance(90);
    assert!(test.has("p1", alice));
    test.clock.advance(101);
    let expired = test.get("p1", alice);
    assert_eq!(code(&expired), Some(DomainErrorCode::PlanExpired));
    assert_eq!(test.store.total_bytes(), 0);
}

#[test]
fn asking_whether_a_plan_is_held_is_no_access() {
    let test = Setup::new(10, 1_000_000);
    let (alice, bob) = (&test.alice, &test.bob);
    let id = PlanId::parse("p1").unwrap();
    let holds = |owner: &UserId| run(test.store.holds(&id, owner));
    assert!(!holds(alice));
    test.put("p1", 0, alice);
    assert!(!holds(bob));
    test.clock.advance(100);
    assert!(holds(alice));
    test.clock.advance(1);
    assert!(!holds(alice));
    assert!(!test.has("p1", alice));
}

#[test]
fn beyond_the_cap_of_a_user_that_users_least_recently_used_plan_goes() {
    let test = Setup::new(2, 1_000_000);
    let (alice, bob) = (&test.alice, &test.bob);
    test.put("a1", 0, alice);
    test.put("b1", 0, bob);
    test.put("a2", 0, alice);
    assert!(test.has("a1", alice));
    test.put("a3", 0, alice);
    let kept = ["a1", "a2", "a3"].map(|id| test.has(id, alice));
    assert_eq!(kept, [true, false, true]);
    assert!(test.has("b1", bob));
}

#[test]
fn beyond_the_total_size_anyones_least_recently_used_plans_go_but_never_the_new_one() {
    let one = estimate_plan_bytes(&plan("xx", 400));
    let test = Setup::new(10, one * 2);
    let (alice, bob) = (&test.alice, &test.bob);
    test.put("b1", 400, bob);
    test.put("a1", 400, alice);
    test.put("a2", 400, alice);
    assert!(!test.has("b1", bob));
    assert!(test.has("a1", alice));
    assert!(test.has("a2", alice));
    assert_eq!(test.store.total_bytes(), one * 2);
    test.put("big", 10_000, alice);
    assert!(test.has("big", alice));
    assert!(!test.has("a2", alice));
}

#[test]
fn only_the_owner_deletes_a_plan_and_a_sweep_removes_the_expired_ones() {
    let test = Setup::new(10, 1_000_000);
    let (alice, bob) = (&test.alice, &test.bob);
    test.put("p1", 0, alice);
    test.put("p2", 0, alice);
    test.delete("p1", bob);
    assert!(test.has("p1", alice));
    test.delete("p1", alice);
    assert!(!test.has("p1", alice));
    test.clock.advance(50);
    test.put("p3", 0, alice);
    test.clock.advance(60);
    assert_eq!(run(test.store.sweep()), 1);
    assert!(test.has("p3", alice));
}
