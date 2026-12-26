//! Described screens of plugins (ADR-0050): who may open one, and what goes to and fro.

use fdash_application::plugins::{ManifestScreen, PluginCaller};
use fdash_application::ports::{PluginGuestAnswer, PluginGuestCall};
use fdash_application::screens::{MAX_SCREEN_UPDATE_BYTES, NewScreen};
use fdash_application::testing::{Recording, discovered, test_manifest};
use fdash_application::{CoreEvent, ScreenChange};
use fdash_domain::{DeviceKind, DomainError, DomainErrorCode, PluginSource, UserIdentity};
use fdash_json::Json;

use super::plugin_core::{PluginCore, code, guest, plugin_error};

const SCREEN: (&str, &str) = ("shelf", "shelf.books");

fn setup() -> PluginCore {
    let mut manifest = test_manifest("shelf");
    manifest.capabilities.uses = vec!["screens".to_owned()];
    manifest.contributes.screens = vec![ManifestScreen {
        id: SCREEN.1.to_owned(),
        title: "Books".into(),
    }];
    let test = PluginCore::new([discovered(manifest, PluginSource::Installed)]);
    test.answer_with(|_, _| Ok(PluginGuestAnswer::RunScreen(())));
    test
}

impl PluginCore {
    fn open(&self, session: &str, screen_id: &str) -> Result<(), DomainError> {
        self.open_as(&(&self.owner).into(), session, screen_id)
    }

    fn open_as(
        &self,
        caller: &PluginCaller,
        session: &str,
        screen_id: &str,
    ) -> Result<(), DomainError> {
        let screen = NewScreen {
            session: session.to_owned(),
            plugin_id: SCREEN.0.to_owned(),
            screen_id: screen_id.to_owned(),
            opening: 7.into(),
        };
        let open = &self.use_cases.open_plugin_screen;
        let opened = self.run(open.execute(caller, screen));
        self.core.tasks.settle();
        opened
    }

    fn send(&self, user: &UserIdentity, messages: &[u64]) -> Result<(), DomainError> {
        let messages = messages
            .iter()
            .map(|&number| (number, u32::try_from(number).unwrap().into()));
        let send = &self.use_cases.send_screen_messages;
        let answer = self.run(send.execute(user, SCREEN, "one", messages.collect()));
        self.core.tasks.settle();
        answer
    }

    fn close(&self, user: &UserIdentity) {
        let close = &self.use_cases.close_plugin_screen;
        self.run(close.execute(user, SCREEN, "one")).unwrap();
        self.core.tasks.settle();
    }

    /// What the plugin gets of what was sent.
    fn taken(&self) -> Option<Vec<Json>> {
        let (_, call) = self.calls.all().pop().unwrap();
        let PluginGuestCall::RunScreen(screen) = call else {
            panic!("no screen was run");
        };
        self.run(screen.link.next())
    }

    /// What was told of the screens since the last question.
    fn told(&self) -> Vec<(String, ScreenChange)> {
        let events = self.core.events.events.take().into_iter();
        let told = events.filter_map(|event| match event {
            CoreEvent::ScreenChanged {
                session, change, ..
            } => Some((session, change)),
            _ => None,
        });
        told.collect()
    }

    fn tell(&self, update: Json) {
        let (_, call) = self.calls.all().pop().unwrap();
        if let PluginGuestCall::RunScreen(screen) = call {
            screen.link.update(update);
        }
        self.core.tasks.settle();
    }
}

fn ended(error: Option<DomainErrorCode>) -> impl Fn(&(String, ScreenChange)) -> bool {
    move |(session, change)| {
        let ScreenChange::Ended(why) = change else {
            return false;
        };
        session == "one" && why.as_ref().map(|error| error.code) == error
    }
}

#[test]
fn opens_a_declared_screen_once() {
    let test = setup();
    assert_eq!(test.open("one", SCREEN.1), Ok(()));
    let (plugin, call) = test.calls.all().remove(0);
    let PluginGuestCall::RunScreen(screen) = call else {
        panic!("no screen was run");
    };
    assert_eq!((plugin.as_str(), &*screen.screen_id), SCREEN);
    assert_eq!(screen.opening, 7.into());
    let again = test.open("one", SCREEN.1);
    assert_eq!(code(&again), Some(DomainErrorCode::AlreadyExists));
    let missing = test.open("two", "shelf.missing");
    assert_eq!(code(&missing), Some(DomainErrorCode::NotFound));
    test.disable("shelf");
    assert!(test.open("two", SCREEN.1).is_err());
}

#[test]
fn acts_for_the_device_it_was_opened_on() {
    let test = setup();
    let asked = Recording::default();
    let callers = asked.clone();
    test.answer_with(move |_, caller| {
        callers.push(caller.device);
        Ok(PluginGuestAnswer::RunScreen(()))
    });
    for (session, device) in [("one", Some(DeviceKind::Phone)), ("two", None)] {
        let mut caller = PluginCaller::from(&test.owner);
        caller.device = device;
        assert_eq!(test.open_as(&caller, session, SCREEN.1), Ok(()));
    }
    assert_eq!(asked.all(), [Some(DeviceKind::Phone), None]);
}

#[test]
fn a_plugin_without_the_capability_has_no_screens() {
    let test = PluginCore::new([discovered(test_manifest("shelf"), PluginSource::Installed)]);
    assert!(test.open("one", SCREEN.1).is_err());
    assert_eq!(test.calls.all().len(), 0);
}

#[test]
fn hands_on_messages_in_order_and_each_one_once() {
    let test = setup();
    test.open("one", SCREEN.1).unwrap();
    test.send(&test.owner, &[1, 2]).unwrap();
    // A request that is sent again after its answer was lost.
    test.send(&test.owner, &[2, 3]).unwrap();
    assert_eq!(test.taken(), Some(vec![1.into(), 2.into(), 3.into()]));
    test.send(&test.owner, &[]).unwrap();
    test.send(&test.owner, &[4]).unwrap();
    assert_eq!(test.taken(), Some(vec![4.into()]));
}

#[test]
fn only_its_user_reaches_a_screen() {
    let test = setup();
    test.open("one", SCREEN.1).unwrap();
    let sent = test.send(&guest(), &[1]);
    assert_eq!(code(&sent), Some(DomainErrorCode::NotFound));
    test.close(&guest());
    assert_eq!(test.told(), []);
    test.send(&test.owner, &[1]).unwrap();
    assert_eq!(test.taken(), Some(vec![1.into()]));
}

#[test]
fn tells_updates_until_the_screen_is_closed() {
    let test = setup();
    test.open("one", SCREEN.1).unwrap();
    test.tell(5.into());
    assert_eq!(
        test.told(),
        [("one".to_owned(), ScreenChange::Update(5.into()))]
    );
    test.close(&test.owner);
    assert!(test.told().iter().all(ended(None)));
    test.tell(6.into());
    assert_eq!(test.told(), []);
    assert_eq!(test.taken(), None);
    let sent = test.send(&test.owner, &[1]);
    assert_eq!(code(&sent), Some(DomainErrorCode::NotFound));
    // The session is free again.
    assert_eq!(test.open("one", SCREEN.1), Ok(()));
}

#[test]
fn says_why_a_plugin_ended_its_screen() {
    let test = setup();
    test.answer_with(|_, _| Err(plugin_error("crashed")));
    test.open("one", SCREEN.1).unwrap();
    let told = test.told();
    assert_eq!(told.len(), 1);
    assert!(told.iter().all(ended(Some(DomainErrorCode::PluginError))));
}

#[test]
fn closes_a_screen_nobody_was_heard_of_for_long() {
    let test = setup();
    test.open("one", SCREEN.1).unwrap();
    test.core.clock.advance(100_000);
    test.send(&test.owner, &[]).unwrap();
    test.core.clock.advance(100_000);
    test.core.screens.sweep();
    test.core.tasks.settle();
    assert_eq!(test.told(), []);
    test.core.clock.advance(30_000);
    test.core.screens.sweep();
    test.core.tasks.settle();
    assert_eq!(test.told().len(), 1);
}

#[test]
fn ends_a_screen_that_tells_too_much() {
    let test = setup();
    test.open("one", SCREEN.1).unwrap();
    test.tell("x".repeat(MAX_SCREEN_UPDATE_BYTES).as_str().into());
    let told = test.told();
    let first = told.first().unwrap();
    assert!(ended(Some(DomainErrorCode::PluginError))(first));
    let said = test.core.logger.records.all();
    let last = said.last().unwrap();
    assert_eq!(
        last.message,
        "The plugin told 513 KiB of its screen, and a screen can take 512 KiB at once"
    );
    assert_eq!(last.fields.get("screenId"), Some(&SCREEN.1.into()));

    test.open("one", SCREEN.1).unwrap();
    test.told();
    for number in 0..200 {
        test.tell(number.into());
        assert_eq!(test.told().len(), 1);
    }
    test.tell(200.into());
    let told = test.told();
    let first = told.first().unwrap();
    assert!(ended(Some(DomainErrorCode::PluginError))(first));
}
