//! Remembers what mutating requests led to, so that a repeated request gets the first answer (ADR-0017).

use std::any::Any;
use std::collections::{BTreeMap, HashMap};
use std::fmt;
use std::panic::{AssertUnwindSafe, resume_unwind};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};

use fdash_domain::{DomainError, DomainErrorCode};
use futures_util::FutureExt as _;
use futures_util::future::{BoxFuture, Shared};

use crate::ports::Clock;

/// Remembers the outcome of mutating requests by client idempotency key (B3, ADR-0017), so a retried
/// request (lost response, double click, reconnect) returns the original outcome instead of acting
/// twice. In memory only, with a limited lifetime: a restart forgets the keys, which is safe because plan
/// submission is idempotent by plan id on its own.
///
/// - The same scope and key with the same request fingerprint returns the stored outcome, also while
///   the first request is still running.
/// - The same key with a different request is a client bug: `CONFLICT`.
/// - A failure of the work (`E`, a thrown error in Node) and a panic are not remembered.
///
/// The work goes on while anyone who asked for it waits. When all of them went away it stands still, and
/// the next request with the key goes on with it; whoever must not depend on that runs the call in a task
/// of its own.
pub struct IdempotencyCache<T, E> {
    clock: Arc<dyn Clock>,
    ttl_ms: i64,
    max_entries: usize,
    entries: Arc<Mutex<Entries<T, E>>>,
}

type Running<T, E> = Shared<BoxFuture<'static, Outcome<T, E>>>;

#[derive(Clone)]
enum Outcome<T, E> {
    Finished(Result<T, E>),
    Panicked(Arc<Mutex<Option<Box<dyn Any + Send>>>>),
}

struct Entries<T, E> {
    /// By the order they were first used in.
    by_age: BTreeMap<u64, Entry<T, E>>,
    ages: HashMap<String, u64>,
    next_age: u64,
}

struct Entry<T, E> {
    id: String,
    fingerprint: String,
    outcome: Running<T, E>,
    expires_at: i64,
}

impl<T, E> IdempotencyCache<T, E>
where
    T: Clone + Send + Sync + 'static,
    E: Clone + Send + Sync + 'static,
{
    /// `ttl_ms`: how long a key is remembered after its first use. `max_entries`: the most keys
    /// remembered; the oldest are forgotten first.
    pub fn new(clock: Arc<dyn Clock>, ttl_ms: i64, max_entries: usize) -> Self {
        Self {
            clock,
            ttl_ms,
            max_entries,
            entries: Arc::default(),
        }
    }

    /// The outcome of `work`, or of the request that used the key before. When the work panics, whoever
    /// finds it out first panics too and the others get `IO_ERROR`.
    pub async fn run(
        &self,
        scope: &str,
        key: &str,
        fingerprint: &str,
        work: impl Future<Output = Result<T, E>> + Send + 'static,
    ) -> Result<Result<T, E>, DomainError> {
        let outcome = self.outcome(format!("{scope}\0{key}"), fingerprint, work)?;
        match outcome.await {
            Outcome::Finished(result) => Ok(result),
            Outcome::Panicked(panic) => {
                let panic = panic.lock().unwrap_or_else(PoisonError::into_inner).take();
                match panic {
                    Some(panic) => resume_unwind(panic),
                    None => Err(DomainError::new(
                        DomainErrorCode::IoError,
                        "Internal server error",
                    )),
                }
            }
        }
    }

    fn outcome(
        &self,
        id: String,
        fingerprint: &str,
        work: impl Future<Output = Result<T, E>> + Send + 'static,
    ) -> Result<Running<T, E>, DomainError> {
        let now = self.clock.elapsed();
        let mut entries = lock(&self.entries);
        entries.expire(now);
        if let Some(entry) = entries.get(&id) {
            return if entry.fingerprint == fingerprint {
                Ok(entry.outcome.clone())
            } else {
                Err(DomainError::new(
                    DomainErrorCode::Conflict,
                    "The idempotency key was already used for a different request",
                ))
            };
        }
        let age = entries.next_age;
        // Weak: an entry must not keep the entries it stands in alive.
        let outcome = finish(work, Arc::downgrade(&self.entries), age);
        let outcome = outcome.boxed().shared();
        entries.add(Entry {
            id,
            fingerprint: fingerprint.to_owned(),
            outcome: outcome.clone(),
            expires_at: now + self.ttl_ms,
        });
        while entries.by_age.len() > self.max_entries {
            entries.remove_oldest();
        }
        Ok(outcome)
    }

    /// How many keys are remembered.
    pub fn len(&self) -> usize {
        lock(&self.entries).by_age.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// Runs the work and forgets its entry when it did not end with an outcome to remember.
async fn finish<T, E>(
    work: impl Future<Output = Result<T, E>> + Send,
    entries: Weak<Mutex<Entries<T, E>>>,
    age: u64,
) -> Outcome<T, E> {
    let outcome = match AssertUnwindSafe(work).catch_unwind().await {
        Ok(result) => Outcome::Finished(result),
        Err(panic) => Outcome::Panicked(Arc::new(Mutex::new(Some(panic)))),
    };
    if !matches!(outcome, Outcome::Finished(Ok(_)))
        && let Some(entries) = entries.upgrade()
    {
        // Dropped after the lock: it holds the last copy of this very future's state.
        let forgotten = lock(&entries).remove(age);
        drop(forgotten);
    }
    outcome
}

fn lock<T, E>(entries: &Mutex<Entries<T, E>>) -> MutexGuard<'_, Entries<T, E>> {
    entries.lock().unwrap_or_else(PoisonError::into_inner)
}

impl<T, E> Entries<T, E> {
    fn get(&self, id: &str) -> Option<&Entry<T, E>> {
        self.by_age.get(self.ages.get(id)?)
    }

    fn add(&mut self, entry: Entry<T, E>) {
        self.ages.insert(entry.id.clone(), self.next_age);
        self.by_age.insert(self.next_age, entry);
        self.next_age += 1;
    }

    fn remove(&mut self, age: u64) -> Option<Entry<T, E>> {
        let entry = self.by_age.remove(&age)?;
        self.ages.remove(&entry.id);
        Some(entry)
    }

    fn remove_oldest(&mut self) {
        if let Some((_, entry)) = self.by_age.pop_first() {
            self.ages.remove(&entry.id);
        }
    }

    fn expire(&mut self, now: i64) {
        while let Some(oldest) = self.by_age.first_entry() {
            if oldest.get().expires_at > now {
                break;
            }
            let entry = oldest.remove();
            self.ages.remove(&entry.id);
        }
    }
}

impl<T, E> Default for Entries<T, E> {
    fn default() -> Self {
        Self {
            by_age: BTreeMap::new(),
            ages: HashMap::new(),
            next_age: 0,
        }
    }
}

impl<T, E> fmt::Debug for IdempotencyCache<T, E> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("IdempotencyCache");
        fields.field("ttl_ms", &self.ttl_ms);
        fields
            .field("max_entries", &self.max_entries)
            .finish_non_exhaustive()
    }
}

#[cfg(test)]
mod tests {
    use std::panic::{AssertUnwindSafe, catch_unwind};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use fdash_domain::DomainErrorCode;
    use futures_util::FutureExt as _;
    use futures_util::future::{self, BoxFuture};
    use tokio::sync::oneshot;

    use super::IdempotencyCache;
    use crate::testing::{FakeClock, TestTasks};

    type Work = BoxFuture<'static, Result<String, String>>;

    struct Setup {
        clock: Arc<FakeClock>,
        cache: Arc<IdempotencyCache<String, String>>,
        runs: Arc<AtomicUsize>,
    }

    impl Setup {
        fn new() -> Self {
            let clock = Arc::new(FakeClock::default());
            Self {
                cache: Arc::new(IdempotencyCache::new(clock.clone(), 1000, 2)),
                clock,
                runs: Arc::default(),
            }
        }

        fn work(&self) -> Work {
            let runs = Arc::clone(&self.runs);
            async move {
                Ok(format!(
                    "result {}",
                    runs.fetch_add(1, Ordering::SeqCst) + 1
                ))
            }
            .boxed()
        }

        fn runs(&self) -> usize {
            self.runs.load(Ordering::SeqCst)
        }

        fn run(&self, scope: &str, fingerprint: &str, work: Work) -> Result<String, String> {
            let ran = self.cache.run(scope, "k", fingerprint, work);
            TestTasks::default().run(ran).unwrap()
        }
    }

    fn result(number: usize) -> String {
        format!("result {number}")
    }

    #[test]
    fn returns_the_original_outcome_for_a_repeated_key_and_request() {
        let setup = Setup::new();
        assert_eq!(setup.run("s", "body", setup.work()), Ok(result(1)));
        assert_eq!(setup.run("s", "body", setup.work()), Ok(result(1)));
        assert_eq!(setup.runs(), 1);
    }

    #[test]
    fn shares_a_running_request_with_its_concurrent_repeat() {
        let setup = Setup::new();
        let (first, second) = TestTasks::default().run(future::join(
            setup.cache.run("s", "k", "f", setup.work()),
            setup.cache.run("s", "k", "f", setup.work()),
        ));
        assert_eq!(first, second);
        assert_eq!(setup.runs(), 1);
    }

    #[test]
    fn refuses_a_reused_key_with_a_different_request() {
        let setup = Setup::new();
        setup.run("s", "f1", setup.work()).unwrap();
        let other = setup.cache.run("s", "k", "f2", setup.work());
        let refused = TestTasks::default().run(other).unwrap_err();
        assert_eq!(refused.code, DomainErrorCode::Conflict);
    }

    #[test]
    fn keeps_scopes_apart_forgets_keys_after_the_lifetime_and_bounds_its_size() {
        let setup = Setup::new();
        setup.run("user-a", "f", setup.work()).unwrap();
        setup.run("user-b", "f", setup.work()).unwrap();
        assert_eq!(setup.runs(), 2);
        setup.run("user-c", "f", setup.work()).unwrap();
        assert_eq!(setup.cache.len(), 2);
        setup.clock.advance(1000);
        assert_eq!(setup.run("user-a", "f", setup.work()), Ok(result(4)));
        assert_eq!(setup.cache.len(), 1);
    }

    #[test]
    fn answers_a_failure_to_everyone_waiting_and_forgets_it() {
        let setup = Setup::new();
        let (open, opened) = oneshot::channel::<()>();
        let failing = async move {
            opened.await.unwrap();
            Err("bug".to_owned())
        };
        let (first, second, ()) = TestTasks::default().run(future::join3(
            setup.cache.run("s", "k", "f", failing),
            setup.cache.run("s", "k", "f", setup.work()),
            async { open.send(()).unwrap() },
        ));
        assert_eq!(first, Ok(Err("bug".to_owned())));
        assert_eq!(second, first);
        assert!(setup.cache.is_empty());
        assert_eq!(setup.run("s", "f", setup.work()), Ok(result(1)));
    }

    #[test]
    fn a_panic_reaches_everyone_waiting_and_leaves_the_key_free() {
        let setup = Setup::new();
        let (open, opened) = oneshot::channel::<()>();
        let panicking = async move {
            opened.await.unwrap();
            panic!("bug in the work")
        };
        let guarded = |work: Work| {
            let ran = setup.cache.run("s", "k", "f", work);
            AssertUnwindSafe(ran).catch_unwind()
        };
        let (first, second, ()) = TestTasks::default().run(future::join3(
            guarded(panicking.boxed()),
            guarded(setup.work()),
            async { open.send(()).unwrap() },
        ));
        assert!(first.is_err(), "the panic goes on, so that it is logged");
        assert_eq!(second.unwrap().unwrap_err().code, DomainErrorCode::IoError);
        assert!(setup.cache.is_empty());
        assert_eq!(setup.run("s", "f", setup.work()), Ok(result(1)));
    }

    #[test]
    fn a_panic_before_the_first_wait_leaves_the_key_free() {
        let setup = Setup::new();
        let panicking = || setup.run("s", "f", async { panic!("bug") }.boxed());
        assert!(catch_unwind(AssertUnwindSafe(panicking)).is_err());
        assert_eq!(setup.run("s", "f", setup.work()), Ok(result(1)));
    }

    #[test]
    fn a_dropped_request_leaves_the_joined_and_the_next_one_their_outcome() {
        let setup = Setup::new();
        let tasks = TestTasks::default();
        let (open, opened) = oneshot::channel::<()>();
        let work = setup.work();
        let slow = async move {
            opened.await.unwrap();
            work.await
        };
        let mut first = setup.cache.run("s", "k", "f", slow).boxed();
        let mut joined = setup.cache.run("s", "k", "f", setup.work()).boxed();
        tasks.run(async {
            assert!(future::poll_immediate(&mut first).await.is_none());
            assert!(future::poll_immediate(&mut joined).await.is_none());
        });
        drop(first);
        let (outcome, ()) = tasks.run(future::join(joined, async { open.send(()).unwrap() }));
        assert_eq!(outcome, Ok(Ok(result(1))));

        // Everyone went away while it ran: the next request goes on with it.
        let (open, opened) = oneshot::channel::<()>();
        let work = setup.work();
        let slow = async move {
            opened.await.unwrap();
            work.await
        };
        let alone = setup.cache.run("other", "k", "f", slow);
        assert!(tasks.run(future::poll_immediate(alone.boxed())).is_none());
        open.send(()).unwrap();
        assert_eq!(setup.run("other", "f", setup.work()), Ok(result(2)));
        assert_eq!(setup.runs(), 2);
    }
}
