//! The Rust screens answer the sessions of the TypeScript SDK with the same updates.
use std::{cell::RefCell, rc::Rc};

use described_screens_rust::{File, Screen, Session, context::Shared, samples};
use serde_json::{Value, json};

fn store(kv: &Value, shared: &mut Shared) {
    for (key, value) in kv.as_object().into_iter().flatten() {
        shared.kv.insert(key.clone(), value.clone());
    }
}

fn replay<S: Screen>(name: &str) {
    let path = format!(
        "{}/../../packages/contracts/screens/sessions/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let session: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let mut shared = Shared::default();
    // As the SDK hands paths to tasks; the spike knows only names that are texts.
    for file in session["opening"]["files"].as_array().into_iter().flatten() {
        let names = &file["path"]["segments"];
        let segments = names.as_array().unwrap().iter();
        let segments: Vec<Value> = segments
            .map(|name| json!({ "tag": "text", "val": name }))
            .collect();
        shared.files.push(File {
            key: json!([file["path"]["rootId"], names]).to_string(),
            path: json!({ "rootId": file["path"]["rootId"], "mounts": [], "segments": segments }),
            display_name: file["displayName"].as_str().unwrap().to_owned(),
            kind: file["kind"].as_str().unwrap().to_owned(),
        });
    }
    store(&session["kv"], &mut shared);
    let mut saved = Value::Null;
    let mut shared = Rc::new(RefCell::new(shared));
    let mut screen = Session::<S>::open(shared.clone());
    for step in session["steps"].as_array().unwrap() {
        if step["restart"] == true {
            let old = shared.take();
            let saves = screen
                .updates
                .iter()
                .flat_map(|update| update["calls"].as_array());
            let last = saves.flatten().rfind(|call| call["name"] == "saveState");
            saved = last.map_or(saved, |call| call["state"].clone());
            shared = Rc::new(RefCell::new(Shared {
                kv: old.kv,
                files: old.files,
                saved: saved.clone(),
                ..Shared::default()
            }));
            screen = Session::<S>::open(shared.clone());
        }
        store(&step["kv"], &mut shared.borrow_mut());
        let before = screen.updates.len();
        if let Some(messages) = step["messages"].as_array() {
            let seen = screen
                .updates
                .last()
                .map_or(json!(0), |update| update["version"].clone());
            let mut messages = messages.clone();
            for message in &mut messages {
                if message["seen"].is_null() {
                    message["seen"] = seen.clone();
                }
            }
            screen.receive(&messages);
        }
        screen.settle(step["ms"].as_u64().unwrap_or(30));
        assert_eq!(
            json!(screen.updates[before..]),
            step["updates"],
            "{name}: {}",
            step["what"]
        );
    }
}

#[test]
fn greeting() {
    replay::<samples::Greeting>("greeting");
}

#[test]
fn tags() {
    replay::<samples::Tags>("tags");
}

#[test]
fn importer() {
    replay::<samples::Importer>("importer");
}

#[test]
fn rename() {
    replay::<samples::Rename>("rename");
}

#[test]
fn duplicates() {
    replay::<samples::Duplicates>("duplicates");
}

#[test]
fn hard_cases() {
    replay::<samples::HardCases>("hard-cases");
}
