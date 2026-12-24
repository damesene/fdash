//! Calls into a plugin, what it calls meanwhile, and its bytes.

use std::sync::Arc;

use async_trait::async_trait;
use fdash_application::mounts::{MountHandle, MountSource};
use fdash_application::plugins::{MessageLevel, PluginAction, PluginStoreRequest, StoreScope};
use fdash_application::ports::{
    Activate, ByteSource, CloseMount, ComputeColumn, ListMount, OpenMount, PluginColumnEntry,
    PluginHostPool as _, ReadMount, Render, StatMount, byte_source,
};
use fdash_application::testing::test_path;
use fdash_domain::{
    DomainError, DomainErrorCode, EntryKind, EntryName, PixelSize, RenditionFormat,
};
use fdash_json::{Json, JsonObject};
use futures_util::StreamExt as _;

use super::harness::{Hosts, answer, echo, json, log, object, reason, text, well_behaved};
use crate::fake_process::{FakeProcess, settle};

#[tokio::test(start_paused = true)]
async fn a_command_answers_an_action_and_an_unknown_plugin_is_not_active() {
    let hosts = Hosts::new();
    assert_eq!(reason(hosts.command("echo.hi").await), "stopped");
    hosts.pool.activate(&echo()).await.expect("it starts");
    let expected = PluginAction::ShowMessage {
        level: MessageLevel::Info,
        text: "echo.hi".into(),
    };
    assert_eq!(hosts.command("echo.hi").await, Ok(expected));
    let event = "onStartup".to_owned();
    assert_eq!(hosts.call(Activate { event }).await, Ok(()));
}

#[tokio::test(start_paused = true)]
async fn an_unanswered_call_times_out_and_the_host_goes_on() {
    let hosts = Hosts::with(|host, message| {
        if text(message, "method") == "$/cancel" {
            log(host, "cancelled");
        }
        well_behaved(host, message);
    });
    hosts.pool.activate(&echo()).await.expect("it starts");
    assert_eq!(reason(hosts.command("silent").await), "timeout");
    // The plugin learns that nobody waits any more.
    assert_eq!(hosts.events().await.len(), 1);
    assert_eq!(hosts.host().signals.len(), 0);
    hosts.command("echo.hi").await.expect("it still answers");
}

#[tokio::test(start_paused = true)]
async fn an_answer_that_is_not_of_the_interface_fails_the_call() {
    let hosts = Hosts::with(|host, message| match &*text(message, "method") {
        "commands.invoke" => answer(host, message, r#"{"tag":"explode"}"#),
        _ => well_behaved(host, message),
    });
    hosts.pool.activate(&echo()).await.expect("it starts");
    let error = hosts.command("x").await.expect_err("it is refused");
    assert_eq!(error.code, DomainErrorCode::PluginError);
}

#[tokio::test(start_paused = true)]
async fn stored_data_is_served_for_the_caller_of_the_running_call() {
    let hosts = Hosts::with(|host, message| {
        if text(message, "method") == "commands.invoke" {
            let call = json(object(object(message, "params"), "call"), "id");
            for (request, call) in [("9001", &*call), ("9002", "77")] {
                host.say(&format!(
                    r#"{{"jsonrpc":"2.0","id":{request},"method":"kv.set","params":{{"call":{call},"scope":"user","key":"last","value":1}}}}"#
                ));
            }
            host.say(&format!(
                r#"{{"jsonrpc":"2.0","id":9003,"method":"kv.get","params":{{"call":{call},"scope":"user","key":"last"}}}}"#
            ));
        } else {
            well_behaved(host, message);
        }
        match &*json(message, "id") {
            // A call that does not run.
            "9002" => log(
                host,
                &text(object(object(message, "error"), "data"), "code"),
            ),
            "9003" => {
                log(host, &json(message, "result"));
                host.say(r#"{"jsonrpc":"2.0","id":2,"result":{"tag":"none"}}"#);
            }
            _ => {}
        }
    });
    hosts.pool.activate(&echo()).await.expect("it starts");
    assert_eq!(hosts.command("remember").await, Ok(PluginAction::None));
    let requests = hosts.store.0.all();
    assert_eq!(requests.len(), 2);
    for (caller, _) in &requests {
        assert_eq!(caller.plugin_id.as_str(), "echo");
        assert_eq!(caller.user_id.as_str(), "owner");
    }
    let expected = PluginStoreRequest::KvSet {
        scope: StoreScope::User,
        key: "last".into(),
        value: 1.into(),
    };
    assert_eq!(requests[0].1, expected);
    let events = format!("{:?}", hosts.events().await);
    assert!(events.contains("invalidInput"), "{events}");
    assert!(events.contains(r#"{\"n\":1}"#), "{events}");
}

#[tokio::test(start_paused = true)]
async fn imports_of_jobs_are_not_available_in_a_host() {
    let hosts = Hosts::with(|host, message| {
        if text(message, "method") == "commands.invoke" {
            let call = json(object(object(message, "params"), "call"), "id");
            host.say(&format!(
                r#"{{"jsonrpc":"2.0","id":9001,"method":"files.stat","params":{{"call":{call},"path":{{"rootId":"media","mounts":[],"segments":[]}}}}}}"#
            ));
        } else if json(message, "id") == "9001" {
            log(
                host,
                &text(object(object(message, "error"), "data"), "code"),
            );
            host.say(r#"{"jsonrpc":"2.0","id":2,"result":{"tag":"none"}}"#);
        } else {
            well_behaved(host, message);
        }
    });
    hosts.pool.activate(&echo()).await.expect("it starts");
    assert_eq!(hosts.command("look").await, Ok(PluginAction::None));
    let events = format!("{:?}", hosts.events().await);
    assert!(events.contains("unsupported"), "{events}");
}

#[tokio::test(start_paused = true)]
async fn a_column_gets_its_entries_and_answers_values() {
    let hosts = Hosts::with(|host, message| match &*text(message, "method") {
        "columns.compute" => {
            log(host, &json(object(message, "params"), "entries"));
            answer(host, message, "[7]");
        }
        _ => well_behaved(host, message),
    });
    hosts.pool.activate(&echo()).await.expect("it starts");
    let entry = PluginColumnEntry {
        path: test_path("/media/a"),
        kind: EntryKind::File,
        size: Some(3),
        mtime_ms: None,
    };
    let compute = ComputeColumn {
        column_id: "echo.size".to_owned(),
        entries: vec![entry],
    };
    assert_eq!(hosts.call(compute).await, Ok(vec![Json::from(7)]));
    let events = format!("{:?}", hosts.events().await);
    let entries = r#"\"kind\":\"file\",\"size\":3"#;
    assert!(events.contains(entries), "{events}");
}

/// A source file whose content is `abc`.
#[derive(Debug)]
struct Abc;

#[async_trait]
impl MountSource for Abc {
    async fn read(&self, offset: u64, length: u64) -> Result<ByteSource, DomainError> {
        assert_eq!((offset, length), (0, 16));
        Ok(byte_source("abc"))
    }
}

fn mount(id: u64) -> MountHandle {
    let source = Arc::new(Abc);
    MountHandle { id, source }
}

fn name(name: &str) -> EntryName {
    EntryName::parse(name).expect("a name")
}

/// Reads the source of the mount and answers with its bytes, `result` around the id of their stream.
fn mirror(
    host: &Arc<FakeProcess>,
    message: &JsonObject,
    mount: &str,
    result: impl FnOnce(u32) -> String + Send + 'static,
) {
    let call = json(object(object(message, "params"), "call"), "id");
    host.say(&format!(
        r#"{{"jsonrpc":"2.0","id":7000,"method":"source.read","params":{{"call":{call},"mount":{mount},"offset":0,"length":16}}}}"#
    ));
    let (host, message) = (Arc::clone(host), message.clone());
    tokio::spawn(async move {
        settle().await;
        let mut source = host.take_stream();
        let mut copy = host.open_stream();
        let stream = copy.id();
        host.say(&format!(
            r#"{{"jsonrpc":"2.0","method":"$/stream","params":{{"call":{call},"stream":{stream}}}}}"#
        ));
        while let Some(Ok(chunk)) = source.next().await {
            copy.write(chunk).await.expect("the link is open");
        }
        copy.end().await.expect("the link is open");
        answer(&host, &message, &result(stream));
    });
}

async fn all(bytes: ByteSource) -> Vec<Result<bytes::Bytes, DomainError>> {
    bytes.collect().await
}

#[tokio::test(start_paused = true)]
async fn a_rendition_is_made_of_the_served_file_and_checked() {
    let hosts = Hosts::with(|host, message| match &*text(message, "method") {
        "renditions.render" => {
            let mount = json(object(object(message, "params"), "request"), "source");
            mirror(host, message, &mount, |stream| {
                format!(
                    r#"{{"format":"webp","width":2,"height":1,"sourceSize":{{"width":20,"height":10}},"placeholder":{{"format":"thumbhash","value":"AQI="}},"bytes":{stream}}}"#
                )
            });
        }
        _ => well_behaved(host, message),
    });
    hosts.pool.activate(&echo()).await.expect("it starts");
    let render = |formats: &[RenditionFormat]| Render {
        rendition_id: "image".to_owned(),
        source: mount(0x8000_0001),
        source_name: name("a.png"),
        source_size: 3,
        max_edge: 128,
        formats: formats.to_vec(),
    };
    let made = hosts.call(render(&[RenditionFormat::Webp])).await;
    let made = made.expect("an image");
    assert_eq!(made.format, RenditionFormat::Webp);
    let size = |width, height| PixelSize { width, height };
    let sizes = (size(2, 1), Some(size(20, 10)));
    assert_eq!((made.size, made.source_size), sizes);
    assert_eq!(made.placeholder.expect("a placeholder").value, "AQI=");
    assert_eq!(all(made.bytes.0).await, [Ok("abc".into())]);

    // A format that was not asked for.
    let refused = hosts.call(render(&[RenditionFormat::Png])).await;
    let refused = refused.expect_err("it is refused");
    assert_eq!(refused.code, DomainErrorCode::PluginError);
    assert!(refused.message.contains("webp"), "{}", refused.message);
}

#[tokio::test(start_paused = true)]
async fn a_mount_is_opened_read_and_closed() {
    let hosts = Hosts::with(|host, message| match &*text(message, "method") {
        "vfs.open" => answer(host, message, "{}"),
        "vfs.stat" => answer(
            host,
            message,
            r#"{"name":{"tag":"text","val":".."},"kind":"file"}"#,
        ),
        "vfs.listDir" => answer(
            host,
            message,
            r#"{"entries":[{"name":{"tag":"text","val":"in"},"kind":"directory","childCount":2}],"cursor":"1"}"#,
        ),
        "vfs.read" => mirror(host, message, "7", |stream| stream.to_string()),
        "vfs.close" => answer(host, message, "null"),
        _ => well_behaved(host, message),
    });
    hosts.pool.activate(&echo()).await.expect("it starts");
    let list = || ListMount {
        mount: mount(7),
        path: Vec::new(),
        cursor: None,
    };
    // A process that has not opened the mount: the plugin is not asked.
    assert_eq!(reason(hosts.call(list()).await), "mountClosed");
    let open = OpenMount {
        mount: mount(7),
        provider_id: "zip".to_owned(),
        source_name: name("a.zip"),
        source_size: 3,
    };
    assert_eq!(hosts.call(open).await, Ok(()));

    let page = hosts.call(list()).await.expect("a page");
    assert_eq!(page.cursor.as_deref(), Some("1"));
    let [entry] = page.entries.try_into().expect("one entry");
    assert_eq!((entry.name, entry.kind), (name("in"), EntryKind::Directory));
    assert_eq!(entry.child_count, Some(2));

    let path = vec![name("in")];
    let stat = StatMount {
        mount: mount(7),
        path: path.clone(),
    };
    let invalid = hosts.call(stat).await.expect_err("the name is refused");
    assert_eq!(invalid.code, DomainErrorCode::PluginError);

    let read = ReadMount {
        mount: mount(7),
        path,
        range: None,
    };
    let bytes = hosts.call(read).await.expect("the file");
    assert_eq!(all(bytes.0).await, [Ok("abc".into())]);

    for _ in 0..2 {
        assert_eq!(hosts.call(CloseMount { mount: mount(7) }).await, Ok(()));
    }
    assert_eq!(reason(hosts.call(list()).await), "mountClosed");
}
