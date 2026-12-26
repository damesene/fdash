//! The core API on in-memory adapters, served on a port of its own.

use std::fmt;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use fdash_application::CoreEvent;
use fdash_application::ports::{IdentityProvider, TaskSpawner};
use fdash_application::testing::{FakeIdentityProvider, FixedAccessPolicy, TestCore, TestTasks};
use fdash_application::use_cases::UseCases;
use fdash_core_api::{CoreApi, CoreApiParts, EventListener, EventSource, EventSubscription};
use fdash_domain::UserIdentity;
use fdash_server::{HttpOptions, serve};
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

use super::client::{Answer, Connection, PATIENCE, request};

pub(crate) struct TestServer {
    pub(crate) core: TestCore,
    pub(crate) events: Arc<TestEvents>,
    address: SocketAddr,
    stop: Option<oneshot::Sender<()>>,
    running: JoinHandle<std::io::Result<()>>,
}

impl TestServer {
    pub(crate) async fn start(options: HttpOptions) -> Self {
        Self::start_for(Some(UserIdentity::owner()), options).await
    }

    /// Requests without `x-test-user` come from `caller`.
    pub(crate) async fn start_for(caller: Option<UserIdentity>, options: HttpOptions) -> Self {
        let identity = FakeIdentityProvider { fallback: caller };
        Self::start_with(Arc::new(identity), options).await
    }

    pub(crate) async fn start_with(
        identity: Arc<dyn IdentityProvider>,
        options: HttpOptions,
    ) -> Self {
        let core = TestCore::new(FixedAccessPolicy::allow());
        let deps = core.deps();
        let events = Arc::new(TestEvents::default());
        let api = CoreApi::new(CoreApiParts {
            identity,
            logger: core.logger.clone(),
            clock: core.clock.clone(),
            tasks: Arc::new(TokioTasks),
            events: events.clone(),
            mounts: deps.resolver.clone(),
            user_data: &[],
            modules: Vec::new(),
            max_upload_bytes: 1024 * 1024,
            version: "1.2.3".into(),
            start_id: "start-1".into(),
            os_paths: Vec::new(),
            validate_responses: true,
            use_cases: UseCases::new(deps),
        });
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (stop, stopped) = oneshot::channel();
        tokio::spawn(run_tasks_of(core.tasks.clone()));
        let running = tokio::spawn(serve(listener, api, options, async {
            drop(stopped.await);
        }));
        Self {
            core,
            events,
            address,
            stop: Some(stop),
            running,
        }
    }

    pub(crate) async fn connect(&self) -> Connection {
        Connection::open(self.address).await
    }

    /// One request on a connection of its own.
    pub(crate) async fn send(
        &self,
        method: &str,
        target: &str,
        headers: &[(&str, &str)],
    ) -> Answer {
        self.send_body(method, target, headers, "").await
    }

    pub(crate) async fn send_body(
        &self,
        method: &str,
        target: &str,
        headers: &[(&str, &str)],
        body: &str,
    ) -> Answer {
        let request = request(method, target, headers, body);
        self.connect().await.send(&request).await
    }

    pub(crate) async fn get(&self, target: &str) -> Answer {
        self.send("GET", target, &[]).await
    }

    /// Asks the server to end.
    pub(crate) fn stop(&mut self) {
        drop(self.stop.take());
    }

    /// Whether the server ended well.
    pub(crate) async fn ended(self) -> bool {
        let ended = tokio::time::timeout(PATIENCE, self.running).await;
        ended.expect("an end in time").unwrap().is_ok()
    }
}

/// The application's fakes start their tasks in `TestTasks`, which only go on when asked to. Ends with
/// the test's runtime.
async fn run_tasks_of(tasks: TestTasks) {
    loop {
        tasks.settle();
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
}

#[derive(Debug)]
struct TokioTasks;

impl TaskSpawner for TokioTasks {
    fn spawn(&self, task: Pin<Box<dyn Future<Output = ()> + Send>>) {
        drop(tokio::spawn(task));
    }
}

type Listeners = Arc<Mutex<Vec<(usize, EventListener)>>>;

/// An event bus the test publishes to by hand.
#[derive(Default)]
pub(crate) struct TestEvents(Listeners);

struct Subscription(Listeners, usize);

impl TestEvents {
    pub(crate) fn publish(&self, event: &CoreEvent) {
        for (_, listener) in self.0.lock().unwrap().iter() {
            listener(event);
        }
    }

    pub(crate) fn listeners(&self) -> usize {
        self.0.lock().unwrap().len()
    }
}

impl EventSource for TestEvents {
    fn subscribe(&self, listener: EventListener) -> EventSubscription {
        let mut listeners = self.0.lock().unwrap();
        let id = listeners.last().map_or(0, |(last, _)| last + 1);
        listeners.push((id, listener));
        Box::new(Subscription(Arc::clone(&self.0), id))
    }
}

impl Drop for Subscription {
    fn drop(&mut self) {
        self.0.lock().unwrap().retain(|(id, _)| *id != self.1);
    }
}

impl fmt::Debug for TestEvents {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.debug_struct("TestEvents").finish_non_exhaustive()
    }
}
