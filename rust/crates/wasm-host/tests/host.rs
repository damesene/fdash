//! The committed test plugin in wasmtime, and a core played by the test.

#![expect(
    clippy::panic,
    clippy::unwrap_used,
    reason = "a test runs the host on a thread and fails with a panic"
)]

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{Receiver, channel};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use bytes::Bytes;
use fdash_application::ports::{LinkEvent, MessageTransport, OutgoingStream};
use fdash_application::testing::{InMemoryTransport, transport_pair};
use fdash_contracts::plugin_runtime::PLUGIN_API_VERSION;
use fdash_os::compiled_plugin::CacheKey;
use fdash_wasm_host::{Ended, HostOptions, run};

mod compiled;

use compiled::{TEST_PLUGIN, compiled, test_plugin};

/// A component that has nothing.
const EMPTY: &[u8] = b"\0asm\x0d\0\x01\0";
/// A component that only imports an empty instance `wasi:cli/environment@0.2.0`.
const WASI: &[u8] =
    b"\0asm\x0d\0\x01\0\x07\x03\x01\x42\0\x0a\x1f\x01\0\x1awasi:cli/environment@0.2.0\x05\0";
/// The file of the compiled plugin.
const FILE_NAME: &str = "plugin";
const MEMORY: usize = 64 << 20;
const PATIENCE: Duration = Duration::from_secs(60);

/// The test plugin as if it had been built for another version (of the same length) of the plugin API.
fn test_plugin_for(api_version: &str) -> &'static [u8] {
    test_plugin_naming(
        &format!("@{PLUGIN_API_VERSION}"),
        &format!("@{api_version}"),
    )
}

/// The test plugin as if the API it was built for had another name (of the same length) for something.
fn test_plugin_naming(built: &str, other: &str) -> &'static [u8] {
    assert_eq!(built.len(), other.len());
    let mut component = TEST_PLUGIN.to_vec();
    let windows = TEST_PLUGIN.windows(built.len()).enumerate();
    let named: Vec<usize> = windows
        .filter_map(|(at, bytes)| (bytes == built.as_bytes()).then_some(at))
        .collect();
    assert!(!named.is_empty(), "the test plugin does not name {built}");
    for at in named {
        let place = component.iter_mut().skip(at);
        place.zip(other.bytes()).for_each(|(old, new)| *old = new);
    }
    component.leak()
}

/// The core's side of one plugin.
struct Core {
    link: InMemoryTransport,
    said: Receiver<LinkEvent>,
    plugin: JoinHandle<Ended>,
}

/// The plugin's link when the core reads nothing, with the bytes that wait in it.
#[derive(Debug)]
struct Unread(InMemoryTransport, AtomicUsize);

impl MessageTransport for Unread {
    fn send(&self, message: String) -> bool {
        self.1.fetch_add(message.len(), Ordering::Relaxed);
        self.0.send(message)
    }
    fn waiting_bytes(&self) -> usize {
        self.1.load(Ordering::Relaxed)
    }
    fn wait_until_sent(&self) -> bool {
        self.0.wait_until_sent()
    }
    fn open_stream(&self) -> Box<dyn OutgoingStream> {
        self.0.open_stream()
    }
    fn close(&self) {
        self.0.close();
    }
}

impl Core {
    fn start(
        memory_bytes: usize,
        compiled: &[u8],
        link: impl FnOnce(InMemoryTransport) -> Arc<dyn MessageTransport>,
    ) -> Self {
        Self::start_on(PLUGIN_API_VERSION, memory_bytes, compiled, link)
    }

    fn start_on(
        api_version: &str,
        memory_bytes: usize,
        compiled: &[u8],
        link: impl FnOnce(InMemoryTransport) -> Arc<dyn MessageTransport>,
    ) -> Self {
        let [(core, mut events), (plugin, arriving)] = transport_pair();
        let (tell, said) = channel();
        thread::spawn(move || {
            while let Some(event) = events.blocking_recv() {
                let _heard = tell.send(event);
            }
        });
        let options = HostOptions {
            plugin_id: "test".to_owned(),
            api_version: api_version.to_owned(),
            memory_bytes,
        };
        let link = link(plugin);
        let key = CacheKey::new([7; 32]).of_file(FILE_NAME);
        let mut file = key.seal(compiled).to_vec();
        file.extend_from_slice(compiled);
        let read = move |name: &str| match name {
            FILE_NAME => Ok(file.clone()),
            _ => Err("no such file".to_owned()),
        };
        let plugin = thread::spawn(move || run(options, read, link, arriving));
        let core = Self {
            link: core,
            said,
            plugin,
        };
        core.name_file(FILE_NAME, &key.to_hex());
        core
    }

    fn with(compiled: &[u8]) -> Self {
        Self::start(MEMORY, compiled, |link| Arc::new(link))
    }

    /// Where the compiled plugin is.
    fn name_file(&self, file: &str, key: &str) {
        self.say(&format!(
            r#"{{"jsonrpc":"2.0","method":"$/compiled","params":{{"file":"{file}","key":"{key}"}}}}"#
        ));
    }

    /// The test plugin after its handshake.
    fn ready() -> Self {
        Self::ready_on(PLUGIN_API_VERSION)
    }

    /// The test plugin after its handshake with a host of another version.
    fn ready_on(api_version: &str) -> Self {
        let core = Self::start_on(api_version, MEMORY, test_plugin(), |link| Arc::new(link));
        let hello = core.answer("lifecycle.hello", &hello("test"));
        assert_eq!(
            hello,
            result(&format!(
                r#"{{"apiVersion":"{PLUGIN_API_VERSION}","requires":[],"uses":[]}}"#
            ))
        );
        core
    }

    fn say(&self, text: &str) {
        self.link.send(text.to_owned());
    }

    /// A call with the id 7, that of `CALL`.
    fn call(&self, method: &str, params: &str) {
        self.say(&format!(
            r#"{{"jsonrpc":"2.0","id":7,"method":"{method}","params":{params}}}"#
        ));
    }

    fn next(&self) -> String {
        loop {
            if let LinkEvent::Message(message, ..) = self.said.recv_timeout(PATIENCE).unwrap() {
                return message.to_text();
            }
        }
    }

    /// The next message with `part` in it.
    fn next_with(&self, part: &str) -> String {
        loop {
            let message = self.next();
            if message.contains(part) {
                return message;
            }
        }
    }

    /// The answer to a call that asks the core nothing.
    fn answer(&self, method: &str, params: &str) -> String {
        self.call(method, params);
        self.next()
    }

    fn ended(self) -> Ended {
        self.plugin.join().unwrap()
    }
}

fn result(result: &str) -> String {
    format!(r#"{{"jsonrpc":"2.0","id":7,"result":{result}}}"#)
}

fn hello(plugin: &str) -> String {
    format!(
        r#"{{"hello":{{"hostVersion":"1","apiVersions":["{PLUGIN_API_VERSION}"],"capabilities":[],"context":"host","pluginId":"{plugin}"}}}}"#
    )
}

const CALL: &str = r#""call":{"id":7,"caller":{"userId":"owner","displayName":"Owner"}}"#;
const FILE: &str = r#"{"rootId":"a","mounts":[],"segments":[{"tag":"text","val":"f"}]}"#;

fn command(name: &str) -> String {
    format!(
        r#"{{{CALL},"request":{{"commandId":"test.{name}","selection":[{{"rootId":"a","mounts":[],"segments":[{{"tag":"text","val":"x"}}]}}],"cwd":{{"rootId":"a","mounts":[],"segments":[]}},"layout":"dual","pointer":"fine","formValues":{{"k":[1,null]}}}}}}"#
    )
}

fn task(name: &str, selection: &str) -> String {
    format!(r#"{{{CALL},"request":{{"taskId":"{name}","input":{{"selection":[{selection}]}}}}}}"#)
}

#[test]
fn commands_and_tasks_answer_as_in_node() {
    let core = Core::ready();
    let activation = r#"{"activation":{"event":"onCommand:x"}}"#;
    assert_eq!(
        core.answer("lifecycle.activate", activation),
        result("null")
    );
    assert_eq!(
        core.answer("commands.invoke", &command("echo")),
        result(r#"{"tag":"showMessage","val":{"level":"info","text":"selected 1"}}"#)
    );
    assert_eq!(
        core.answer("commands.invoke", &command("plan")),
        result(
            r#"{"tag":"submitPlan","val":{"title":"Create from-plugin","operations":[{"tag":"mkdir","val":{"path":{"rootId":"a","mounts":[],"segments":[{"tag":"text","val":"from-plugin"}]}}}],"conflictPolicy":"skip"}}"#
        )
    );
    // `input` is JSON text inside the component and a value outside.
    let started = core.answer("commands.invoke", &command("task-hash"));
    assert!(started.contains(r#""input":{"selection":[{"#), "{started}");
    let unknown = core.answer("commands.invoke", &command("nothing"));
    assert!(unknown.contains(r#""code":-32000"#), "{unknown}");
    assert!(
        unknown.contains(r#""data":{"code":"notFound""#),
        "{unknown}"
    );
}

#[test]
fn a_host_call_waits_for_its_answer_and_holds_up_no_other_call() {
    let core = Core::ready();
    core.call("tasks.run", &task("kv", ""));
    assert_eq!(
        core.next(),
        r#"{"jsonrpc":"2.0","id":1,"method":"kv.get","params":{"call":7,"scope":"user","key":"runs"}}"#
    );
    core.say(&format!(
        r#"{{"jsonrpc":"2.0","id":8,"method":"commands.invoke","params":{}}}"#,
        command("echo")
    ));
    let other = core.next();
    assert!(
        other.contains(r#""id":8,"result":{"tag":"showMessage""#),
        "{other}"
    );
    core.say(r#"{"jsonrpc":"2.0","id":1,"result":41}"#);
    assert_eq!(
        core.next(),
        r#"{"jsonrpc":"2.0","id":2,"method":"kv.set","params":{"call":7,"scope":"user","key":"runs","value":42}}"#
    );
    core.say(r#"{"jsonrpc":"2.0","id":2,"result":null}"#);
    assert!(core.next().contains(r#""rows":[{"runs":42}]"#));
}

#[test]
fn an_error_of_the_core_reaches_the_plugin_and_comes_back() {
    let core = Core::ready();
    core.call("tasks.run", &task("escape", ""));
    core.next();
    core.say(r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"no","data":{"code":"permissionDenied","message":"no","details":{"a":1}}}}"#);
    let answer = core.next();
    assert!(
        answer.contains(r#""data":{"code":"permissionDenied","message":"no","details":{"a":1}}"#),
        "{answer}"
    );
}

#[test]
fn an_answer_of_another_shape_fails_the_host_call() {
    let core = Core::ready();
    core.call("tasks.run", &task("escape", ""));
    core.next();
    core.say(r#"{"jsonrpc":"2.0","id":1,"result":"a folder"}"#);
    let answer = core.next();
    assert!(
        answer.contains("Invalid result of 'files.stat'"),
        "{answer}"
    );
}

#[test]
fn a_cancelled_call_ends_its_wait() {
    let core = Core::ready();
    core.call("tasks.run", &task("ask", ""));
    assert!(core.next().contains(r#""method":"job.ask""#));
    core.say(r#"{"jsonrpc":"2.0","method":"$/cancel","params":{"id":7}}"#);
    assert_eq!(
        core.next(),
        r#"{"jsonrpc":"2.0","id":7,"error":{"code":-32800,"message":"Cancelled"}}"#
    );
}

/// It is told once: what it asks after that may be cleaning up.
#[test]
fn a_cancelled_call_can_clean_up() {
    let core = Core::ready();
    core.call("tasks.run", &task("clean-up", ""));
    core.next_with("job.ask");
    core.say(r#"{"jsonrpc":"2.0","method":"$/cancel","params":{"id":7}}"#);
    let asked = core.next();
    assert!(asked.contains(r#""method":"kv.set""#), "{asked}");
    core.say(r#"{"jsonrpc":"2.0","id":2,"result":null}"#);
    let answer = core.next();
    assert!(answer.contains(r#""message":"Cancelled""#), "{answer}");
}

#[test]
fn a_file_is_read_in_the_pieces_the_plugin_asks_for() {
    let core = Core::ready();
    core.call("tasks.run", &task("hash", FILE));
    core.next_with("files.read");
    let mut stream = core.link.open_stream();
    let id = stream.id();
    core.say(&format!(r#"{{"jsonrpc":"2.0","id":1,"result":{id}}}"#));
    // Larger than the plugin takes at once.
    for piece in [vec![1; 200_000], vec![2; 3]] {
        stream.write_blocking(Bytes::from(piece)).unwrap();
    }
    stream.end_blocking().unwrap();
    let answer = core.next_with(r#""id":7"#);
    assert!(
        answer.contains(r#""rows":[{"name":"f","size":200003}]"#),
        "{answer}"
    );
}

#[test]
fn a_stream_that_fails_fails_the_read() {
    let core = Core::ready();
    core.call("tasks.run", &task("hash", FILE));
    core.next_with("files.read");
    let stream = core.link.open_stream();
    core.say(&format!(
        r#"{{"jsonrpc":"2.0","id":1,"result":{}}}"#,
        stream.id()
    ));
    drop(stream);
    let answer = core.next_with(r#""id":7"#);
    assert!(answer.contains(r#""code":"ioError""#), "{answer}");
}

#[test]
fn a_call_that_breaks_the_rules_is_refused_and_the_link_stays() {
    let core = Core::ready();
    let refused = core.answer("nothing.known", "{}");
    assert!(refused.contains(r#""code":-32601"#), "{refused}");
    let refused = core.answer("commands.invoke", "{}");
    assert!(refused.contains(r#""code":-32602"#), "{refused}");
    let refused = core.answer("lifecycle.hello", &hello("other"));
    assert!(
        refused.contains("This process runs 'test', not 'other'"),
        "{refused}"
    );
    let missing = core.answer("lifecycle.deactivate", "{}");
    assert_eq!(missing, result("null"));
}

#[test]
fn an_interface_the_plugin_does_not_export_is_unsupported() {
    let core = Core::ready();
    let refused = core.answer("vfs.listDir", &format!(r#"{{{CALL},"mount":1,"path":[]}}"#));
    assert!(
        refused.contains(r#""data":{"code":"unsupported""#),
        "{refused}"
    );
}

#[test]
fn before_the_handshake_nothing_runs() {
    let core = Core::with(test_plugin());
    let early = core.answer("commands.invoke", &command("echo"));
    assert!(early.contains("The plugin is not loaded yet"), "{early}");
    let other = core.answer("lifecycle.hello", &hello("other"));
    assert!(
        other.contains(r#""data":{"code":"invalidInput""#),
        "{other}"
    );
    let own = core.answer("lifecycle.hello", &hello("test"));
    assert!(own.contains("apiVersion"), "{own}");
}

#[test]
fn a_file_that_cannot_run_here_is_named_in_the_answer() {
    let of = |core: Core| core.answer("lifecycle.hello", &hello("test"));
    let wasi = of(Core::with(&compiled(WASI)));
    assert!(
        wasi.contains("fdash does not offer: wasi:cli/environment@0.2.0 (build for"),
        "{wasi}"
    );
    let empty = of(Core::with(&compiled(EMPTY)));
    assert!(
        empty.contains(&format!(
            "The component must export fdash:plugin/lifecycle@{PLUGIN_API_VERSION}"
        )) && empty.contains("it exports none of them"),
        "{empty}"
    );
}

/// A fix or an addition of the plugin API raises its patch version: what was built before keeps running, with every
/// kind of call: one with JSON, one that waits for the core and a stream, which is linked in a way of its own.
#[test]
fn a_component_built_for_an_older_patch_version_runs() {
    let core = Core::ready_on("0.6.7");
    let echo = core.answer("commands.invoke", &command("echo"));
    assert!(echo.contains("selected 1"), "{echo}");
    core.call("tasks.run", &task("kv", ""));
    core.next_with("kv.get");
    core.say(r#"{"jsonrpc":"2.0","id":1,"result":41}"#);
    core.next_with("kv.set");
    core.say(r#"{"jsonrpc":"2.0","id":2,"result":null}"#);
    core.next_with(r#""rows":[{"runs":42}]"#);
    core.call("tasks.run", &task("hash", FILE));
    core.next_with("files.read");
    let mut stream = core.link.open_stream();
    let id = stream.id();
    core.say(&format!(r#"{{"jsonrpc":"2.0","id":3,"result":{id}}}"#));
    stream.write_blocking(Bytes::from_static(b"four")).unwrap();
    stream.end_blocking().unwrap();
    core.next_with(r#""rows":[{"name":"f","size":4}]"#);
}

#[test]
fn a_component_built_for_a_newer_patch_or_another_line_is_refused() {
    let newer = compiled(test_plugin_for("0.6.2"));
    let older_line = compiled(test_plugin_for("0.5.0"));
    let first_of_line = compiled(test_plugin_for("0.6.0"));
    for (api_version, compiled, name) in [
        ("0.6.1", newer.as_slice(), "/kv@0.6.2"),
        ("0.6.1", &older_line, "/kv@0.5.0"),
        ("0.7.0", &first_of_line, "/kv@0.6.0"),
    ] {
        let core = Core::start_on(api_version, MEMORY, compiled, |link| Arc::new(link));
        let answer = core.answer("lifecycle.hello", &hello("test"));
        let reason = format!(
            "built for another version of the plugin API; this fdash runs components for {api_version}"
        );
        assert!(
            answer.contains(&reason) && answer.contains(name),
            "{answer}"
        );
    }
    let core = Core::start_on("0.6.2", MEMORY, &newer, |link| Arc::new(link));
    let answer = core.answer("lifecycle.hello", &hello("test"));
    assert!(answer.contains("apiVersion"), "{answer}");
}

/// The types of a component stand in it and are converted by name, so they need not be those of the host's WIT. To a
/// component, a WIT that got a case or an optional field later is one that has names it does not know: here `write-file`
/// of `operation` and `writable` of `entry`. The guard of the API calls both compatible (`tooling/api-guard`).
#[test]
fn a_component_runs_when_the_host_knows_cases_and_fields_that_it_does_not() {
    let handshake = |component| {
        let core = Core::with(&compiled(component));
        let answer = core.answer("lifecycle.hello", &hello("test"));
        assert!(answer.contains("apiVersion"), "{answer}");
        core
    };
    let core = handshake(test_plugin_naming("write-file", "write-filx"));
    let plan = core.answer("commands.invoke", &command("plan"));
    assert!(plan.contains(r#""operations":[{"tag":"mkdir""#), "{plan}");

    let core = handshake(test_plugin_naming("writable", "writablx"));
    core.call("tasks.run", &task("folders", FILE));
    core.next_with("files.stat");
    core.say(r#"{"jsonrpc":"2.0","id":1,"result":{"name":{"tag":"text","val":"f"},"kind":"directory","writable":true}}"#);
    core.next_with(r#""rows":[{"writable":null}]"#);
}

/// `bytes` alone is linked with types of the host, and with it what it uses: `error-code` cannot grow within a line.
#[test]
fn a_component_with_other_error_codes_than_the_host_does_not_load() {
    let core = Core::with(&compiled(test_plugin_naming("io-error", "io-errox")));
    let answer = core.answer("lifecycle.hello", &hello("test"));
    assert!(
        answer.contains(r#""error""#) && answer.contains("io-errox"),
        "{answer}"
    );
}

#[test]
fn only_the_file_that_the_core_wrote_is_loaded() {
    let key = CacheKey::new([7; 32]).of_file(FILE_NAME).to_hex();
    let foreign = CacheKey::new([8; 32]).of_file(FILE_NAME).to_hex();
    for (file, key, why) in [
        ("other", &key, "no such file"),
        (
            FILE_NAME,
            &foreign,
            "The compiled plugin was changed by another program",
        ),
    ] {
        let core = Core::with(test_plugin());
        core.name_file(file, key);
        let answer = core.answer("lifecycle.hello", &hello("test"));
        let why = format!("The server entry failed to load: {why}");
        assert!(answer.contains(&why), "{answer}");
    }
    // Sealed by the core, but not what wasmtime compiled.
    let core = Core::with(b"no machine code");
    let answer = core.answer("lifecycle.hello", &hello("test"));
    assert!(answer.contains("failed to load"), "{answer}");
}

#[test]
fn a_file_without_a_right_key_breaks_the_link() {
    let core = Core::with(test_plugin());
    core.name_file(FILE_NAME, "short");
    let ended = core.ended();
    assert!(matches!(ended, Ended::BrokenLink(_)), "{ended:?}");
}

#[test]
fn a_panic_ends_the_plugin() {
    let core = Core::ready();
    core.call("commands.invoke", &command("crash"));
    let ended = core.ended();
    assert!(
        matches!(&ended, Ended::Trapped(reason) if reason.contains("unreachable")),
        "{ended:?}"
    );
}

#[test]
fn an_endless_loop_does_not_outlive_the_link() {
    let core = Core::ready();
    core.call("commands.invoke", &command("hang"));
    core.link.close();
    assert_eq!(core.ended(), Ended::LinkClosed);
}

#[test]
fn a_message_of_another_protocol_ends_the_plugin() {
    let core = Core::ready();
    core.say(r#"{"hello":"there"}"#);
    assert_eq!(
        core.ended(),
        Ended::BrokenLink("A message is not a JSON-RPC envelope".to_owned())
    );
}

#[test]
fn a_plugin_gets_no_more_memory_than_its_limit() {
    let core = Core::start(1 << 16, test_plugin(), |link| Arc::new(link));
    let answer = core.answer("lifecycle.hello", &hello("test"));
    assert!(
        answer.contains("the plugin needs more memory than its limit of 0 MB"),
        "{answer}"
    );
}

/// It would log 1 GB.
#[test]
fn a_plugin_that_floods_the_core_ends() {
    let core = Core::start(MEMORY, test_plugin(), |link| {
        Arc::new(Unread(link, AtomicUsize::new(0)))
    });
    core.answer("lifecycle.hello", &hello("test"));
    core.call("commands.invoke", &command("pile-logs"));
    let reason = "the plugin sends messages faster than fdash reads them";
    assert_eq!(core.ended(), Ended::Trapped(reason.to_owned()));
}
