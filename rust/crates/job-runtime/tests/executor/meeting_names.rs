//! Counterpart of `packages/job-runtime/src/executor/meeting-names.test.ts`. Steps of one group whose
//! targets turn out to be one name: the later one sees the earlier one.

use std::collections::BTreeMap;
use std::sync::Arc;

use fdash_application::ports::{BlockingRoots, BlockingVfs, ListOptions};
use fdash_application::testing::{FakeClock, InMemoryRootRegistry, InMemoryVfs, test_path};
use fdash_domain::{
    ConflictPolicy, ConflictResolution, EntryKind, NameCharset, NameRules, Operation,
};

use crate::support::{PlanRun, RunOptions, copy, once, run_on};

struct Mounted {
    clock: Arc<FakeClock>,
    usb: Arc<InMemoryVfs>,
    roots: Arc<dyn BlockingRoots>,
}

fn setup() -> Mounted {
    let clock = Arc::new(FakeClock::new(1_000));
    let media = InMemoryVfs::new(&test_path("/media"), clock.clone());
    media
        .seed_file_at("/a%3Ab", "first", 500)
        .seed_file_at("/a?b", "second", 500)
        .seed_file_at("/d%3Ar/x.txt", "x", 500)
        .seed_file_at("/d?r/y.txt", "y", 500)
        .seed_file_at("/one/new.txt", "one", 500)
        .seed_file_at("/two/new.txt", "two", 500);
    let usb = InMemoryVfs::new(&test_path("/usb"), clock.clone()).with_capabilities(|usb| {
        usb.case_sensitive = false;
        usb.name_rules = Some(NameRules {
            charset: NameCharset::Windows,
            requires_utf8: true,
            max_length: 255,
        });
    });
    usb.seed_dir("/in");
    let again = InMemoryVfs::mount_of(&test_path("/again"), &usb, "/in");
    let [media, usb, again] = [media, usb, again].map(Arc::new);
    let all = [media, Arc::clone(&usb), again];
    Mounted {
        roots: Arc::new(InMemoryRootRegistry::new(all)),
        clock,
        usb,
    }
}

impl Mounted {
    fn run(&self, plan: Vec<Operation>, options: RunOptions<'_>) -> PlanRun {
        run_on(&*self.roots, &*self.clock, plan, options)
    }
}

fn check(resolution: ConflictResolution, policy: ConflictPolicy, expected: &[(&str, &str)]) {
    for is_asked in [false, true] {
        let env = setup();
        let mut answers = vec![once(ConflictResolution::Rename); 2];
        if is_asked {
            answers.push(once(resolution));
        }
        let policy = if is_asked {
            ConflictPolicy::Ask
        } else {
            policy
        };
        let options = RunOptions {
            policy,
            answers,
            ..RunOptions::default()
        };
        let plan = vec![
            copy("/media/a%3Ab", "/usb/a%3Ab"),
            copy("/media/a?b", "/usb/a?b"),
        ];
        let run = env.run(plan, options);
        assert!(run.succeeded(), "{run:?}");
        let listed = env.usb.list(&test_path("/usb"), &ListOptions::default());
        let files = listed.unwrap().entries.into_iter();
        let files: BTreeMap<_, _> = files
            .filter(|entry| entry.kind == EntryKind::File)
            .map(|entry| {
                let name = entry.path.name().unwrap().to_string();
                let text = env.usb.read_text(&format!("/{name}")).unwrap();
                (name, text)
            })
            .collect();
        let expected = expected.iter().copied();
        let expected: BTreeMap<_, _> = expected
            .map(|(name, text)| (name.to_owned(), text.to_owned()))
            .collect();
        assert_eq!(files, expected, "asked: {is_asked}");
    }
}

#[test]
fn two_names_replaced_by_the_same_one_are_overwritten() {
    let expected = [("a_b", "second")];
    check(
        ConflictResolution::Overwrite,
        ConflictPolicy::Overwrite,
        &expected,
    );
}

#[test]
fn two_names_replaced_by_the_same_one_are_skipped() {
    let expected = [("a_b", "first")];
    check(ConflictResolution::Skip, ConflictPolicy::Skip, &expected);
}

#[test]
fn two_names_replaced_by_the_same_one_are_numbered() {
    let expected = [("a_b", "first"), ("a_b (2)", "second")];
    check(
        ConflictResolution::Rename,
        ConflictPolicy::Rename,
        &expected,
    );
}

#[test]
fn merges_two_folders_whose_names_are_replaced_by_the_same_one() {
    let env = setup();
    let options = RunOptions {
        answers: vec![once(ConflictResolution::Rename); 2],
        ..RunOptions::default()
    };
    let plan = vec![
        copy("/media/d%3Ar", "/usb/d%3Ar"),
        copy("/media/d?r", "/usb/d?r"),
    ];
    let run = env.run(plan, options);
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(env.usb.read_text("/d_r/x.txt").as_deref(), Some("x"));
    assert_eq!(env.usb.read_text("/d_r/y.txt").as_deref(), Some("y"));
}

#[test]
fn sees_the_earlier_file_through_another_path_of_the_same_folder() {
    let env = setup();
    let options = RunOptions {
        policy: ConflictPolicy::Rename,
        ..RunOptions::default()
    };
    let plan = vec![
        copy("/media/one/new.txt", "/usb/in/new.txt"),
        copy("/media/two/new.txt", "/again/new.txt"),
    ];
    let run = env.run(plan, options);
    assert!(run.succeeded(), "{run:?}");
    assert_eq!(env.usb.read_text("/in/new.txt").as_deref(), Some("one"));
    assert_eq!(env.usb.read_text("/in/new (2).txt").as_deref(), Some("two"));
}
