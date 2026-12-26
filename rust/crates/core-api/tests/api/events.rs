//! The event protocol and who gets which event. The session checks every message against its contract, so
//! what arrives here is a valid one.

use std::sync::Arc;

use fdash_application::testing::{Recording, test_path};
use fdash_application::{CoreEvent, MountsClosedReason, RestartState, RestartView, ScreenChange};
use fdash_contracts::{API_VERSION, Wire as _};
use fdash_core_api::wire::to_path_dto;
use fdash_core_api::{EventSession, EventSink};
use fdash_domain::{
    ConflictPolicy, EntryName, FileContent, JobId, MountSpec, NewJob, Operation, Plan, PlanId,
    PlanOrigin, ProviderId, UserId, UserIdentity, VfsPath, create_plan_job,
};
use fdash_json::Json;

use crate::support::fixture::{TestApi, json};

#[derive(Debug, Default)]
struct Client {
    sent: Recording<String>,
    closed: Recording<&'static str>,
}

impl EventSink for Client {
    fn send(&self, message: String) {
        self.sent.push(message);
    }

    fn close(&self, reason: &'static str) {
        self.closed.push(reason);
    }
}

struct Connected {
    session: EventSession,
    client: Arc<Client>,
    api: TestApi,
}

fn user(name: &str) -> UserId {
    UserId::parse(name).unwrap()
}

fn connect_as(name: &str) -> Connected {
    let api = TestApi::new();
    let client = Arc::new(Client::default());
    let caller = UserIdentity {
        id: user(name),
        display_name: name.into(),
    };
    let session = api
        .api
        .open_events(&caller, "client-1".into(), client.clone());
    Connected {
        session,
        client,
        api,
    }
}

fn hello() -> String {
    format!(r#"{{"type":"hello","apiVersion":"{API_VERSION}"}}"#)
}

impl Connected {
    fn started(name: &str) -> Self {
        let connected = connect_as(name);
        connected.session.receive(Some(&hello()));
        connected.client.sent.take();
        connected
    }

    /// The messages after `event`.
    fn after(&self, event: &CoreEvent) -> Vec<Json> {
        self.api.events.publish(event);
        let sent = self.client.sent.take().into_iter();
        sent.map(|text| Json::parse(&text).unwrap()).collect()
    }
}

/// What `event` is for the owner, and that `other` gets nothing.
fn only_for_the_owner(event: &CoreEvent) -> Json {
    assert_eq!(Connected::started("other").after(event), []);
    let mut sent = Connected::started("owner").after(event);
    assert_eq!(sent.len(), 1);
    sent.remove(0)
}

fn removed(owner: &str) -> CoreEvent {
    CoreEvent::JobRemoved {
        job_id: JobId::parse("job-1").unwrap(),
        owner_id: user(owner),
    }
}

/// P-13.
#[test]
fn a_job_shows_the_size_and_digest_of_a_written_file_never_its_content() {
    let plan = Plan {
        id: PlanId::parse("plan-1").unwrap(),
        title: "Write".into(),
        origin: PlanOrigin::Core,
        operations: vec![Operation::WriteFile {
            path: test_path("/media/movie.nfo"),
            content: FileContent::new(*b"<movie/>"),
        }],
        conflict_policy: ConflictPolicy::Ask,
    };
    let new = NewJob {
        id: JobId::parse("job-1").unwrap(),
        owner_id: user("owner"),
        now: 1,
    };
    let sent = only_for_the_owner(&CoreEvent::JobUpdated {
        job: Arc::new(create_plan_job(new, Arc::new(plan), None)),
        held_for_restart: false,
    });
    let message = sent.as_object().unwrap();
    assert_eq!(message.get("type"), Some(&Json::from("job.updated")));
    assert_eq!(message.get("version"), Some(&Json::from(7)));
    let text = sent.to_text();
    assert!(!text.contains("PG1vdmllLz4="), "{text}");
    assert!(!text.contains("<movie/>"), "{text}");
    assert!(text.contains(r#""size":8"#), "{text}");
}

#[test]
fn a_removed_job_is_told_only_to_its_owner() {
    let expected = json(r#"{"type":"job.removed","version":1,"seq":1,"payload":{"id":"job-1"}}"#);
    assert_eq!(only_for_the_owner(&removed("owner")), expected);
}

#[test]
fn what_a_screen_shows_is_told_only_to_its_owner() {
    let update = r#"{"seen":0,"elements":[]}"#;
    let changes = [
        (
            ScreenChange::Update(json(update)),
            format!(r#"{{"session":"s","update":{update}}}"#),
        ),
        (
            ScreenChange::Ended(None),
            r#"{"session":"s","ended":{}}"#.into(),
        ),
    ];
    for (change, payload) in changes {
        let sent = only_for_the_owner(&CoreEvent::ScreenChanged {
            owner_id: user("owner"),
            session: "s".into(),
            change,
        });
        let expected =
            format!(r#"{{"type":"screen.changed","version":1,"seq":1,"payload":{payload}}}"#);
        assert_eq!(sent, json(&expected));
    }
}

#[test]
fn a_change_of_user_data_is_told_only_to_its_owner() {
    let cases = [
        ("notes", None, Some(2), r#"{"key":"notes","revision":2}"#),
        (
            "sets",
            Some("a"),
            Some(5),
            r#"{"key":"sets","id":"a","revision":5}"#,
        ),
        ("sets", Some("a"), None, r#"{"key":"sets","id":"a"}"#),
    ];
    for (key, id, revision, expected) in cases {
        let sent = only_for_the_owner(&CoreEvent::UserDataChanged {
            user_id: user("owner"),
            key: key.into(),
            id: id.map(Into::into),
            revision,
        });
        let payload = sent.as_object().unwrap().get("payload").cloned();
        assert_eq!(payload, Some(json(expected)));
    }
}

#[test]
fn everyone_hears_of_plugin_changes_and_of_the_restart() {
    let restart = CoreEvent::Restart(RestartView {
        state: RestartState::Scheduled { requested_at: 5 },
        pending_changes: true,
        running_jobs: 2,
        start_id: "start-1".into(),
    });
    let restarting = r#"{"type":"system.restart","version":1,"seq":1,"payload":{"state":
        {"status":"scheduled","mode":"afterJobs","requestedAt":5,"pendingChanges":true,
        "runningJobs":2,"startId":"start-1"}}}"#;
    let plugins = r#"{"type":"plugins.changed","version":1,"seq":1,"payload":{}}"#;
    for name in ["owner", "other"] {
        let sent = Connected::started(name).after(&CoreEvent::PluginsChanged);
        assert_eq!(sent, [json(plugins)]);
        assert_eq!(Connected::started(name).after(&restart), [json(restarting)]);
    }
}

#[test]
fn a_client_hears_only_of_the_closed_mounts_its_tabs_show() {
    let connected = Connected::started("owner");
    let root = |name: &str| {
        let source = test_path("/media").child(&EntryName::parse(name).unwrap());
        let provider_id = ProviderId::parse("archive.zip").unwrap();
        VfsPath::mount_root(MountSpec {
            source,
            provider_id,
        })
        .unwrap()
    };
    let closed = CoreEvent::MountsClosed {
        roots: vec![root("a.zip"), root("b.zip")],
        reason: MountsClosedReason::SourceChanged,
    };
    assert_eq!(connected.after(&closed), []);

    let shown = to_path_dto(&root("a.zip")).to_json_text();
    let in_use = format!(r#"{{"type":"mounts.inUse","paths":[{shown}]}}"#);
    connected.session.receive(Some(&in_use));
    let expected = format!(
        r#"{{"type":"mounts.closed","version":1,"seq":1,"payload":{{"roots":[{shown}],"reason":"sourceChanged"}}}}"#
    );
    assert_eq!(connected.after(&closed), [json(&expected)]);
}

#[test]
fn answers_hello_with_welcome_and_resync_for_a_client_that_had_state() {
    let Connected {
        session, client, ..
    } = connect_as("owner");
    assert!(!session.started());
    let hello = hello().replace('}', r#","lastSeq":4}"#);
    session.receive(Some(&hello));
    assert!(session.started());
    let welcome = format!(
        r#"{{"type":"welcome","version":1,"seq":0,"payload":{{"apiVersion":"{API_VERSION}","build":"test","startId":"start","resumed":false}}}}"#
    );
    let resync = r#"{"type":"resync","version":1,"seq":0,"payload":{}}"#;
    let sent = client.sent.all().into_iter();
    let sent: Vec<_> = sent.map(|text| Json::parse(&text).unwrap()).collect();
    assert_eq!(sent, [json(&welcome), json(resync)]);
}

#[test]
fn numbers_the_events_its_user_may_see_and_skips_the_others() {
    let connected = Connected::started("owner");
    for owner in ["owner", "other"] {
        connected.api.events.publish(&removed(owner));
    }
    let sent = connected.after(&removed("owner"));
    let numbers = sent
        .iter()
        .map(|message| message.as_object().unwrap().get("seq"));
    assert!(numbers.eq([Some(&Json::from(1)), Some(&Json::from(2))]));
}

#[test]
fn closes_on_a_message_before_hello_a_second_hello_or_an_invalid_message() {
    let hello = hello();
    let in_use = r#"{"type":"mounts.inUse","paths":[]}"#;
    let cases: [(&[Option<&str>], _); 5] = [
        (&[Some(in_use)], "Expected hello"),
        (&[Some(&hello), Some(&hello)], "hello was already sent"),
        (&[Some("42")], "Invalid message"),
        (&[Some("{")], "Invalid message"),
        (&[Some(&hello), None], "Invalid message"),
    ];
    for (messages, reason) in cases {
        let connected = connect_as("owner");
        for message in messages {
            connected.session.receive(*message);
        }
        assert_eq!(connected.client.closed.all(), [reason]);
        assert_eq!(connected.api.events.listeners(), 0);
    }
}

#[test]
fn stops_its_events_when_it_ends() {
    let Connected {
        session,
        client,
        api,
    } = Connected::started("owner");
    assert_eq!(api.events.listeners(), 1);
    drop(session);
    api.events.publish(&removed("owner"));
    assert!(client.sent.is_empty());
    assert_eq!(api.events.listeners(), 0);
}
