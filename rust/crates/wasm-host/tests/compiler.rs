//! No counterpart: compiles one component over a link.

#![expect(
    clippy::panic,
    clippy::unwrap_used,
    reason = "a test runs the compiler on a thread and fails with a panic"
)]

mod compiled;

use bytes::Bytes;
use fdash_application::ports::MessageTransport as _;
use fdash_wasm_host::Ended;

use compiled::{Compiler, TEST_PLUGIN, test_plugin};

#[test]
fn a_component_comes_back_compiled() {
    let compiled = test_plugin();
    assert!(compiled.len() > TEST_PLUGIN.len(), "{}", compiled.len());
}

#[test]
fn a_file_that_is_no_component_is_named_in_the_answer() {
    for file in [&b"no component"[..], b"", b"\0asm\x01\0\0\0"] {
        let mut compiler = Compiler::start();
        compiler.ask(file);
        let (answer, _) = compiler.answer();
        let expected =
            r#"{"type":"failed","reason":"The file is not a valid WebAssembly component"#;
        assert!(answer.starts_with(expected), "{answer}");
    }
}

#[test]
fn it_ends_with_its_link_and_with_a_wrong_message() {
    let compiler = Compiler::start();
    compiler.link.close();
    assert_eq!(compiler.ended(), Ended::LinkClosed);

    let compiler = Compiler::start();
    compiler.link.send(r#"{"type":"other"}"#.to_owned());
    let ended = compiler.ended();
    assert!(matches!(ended, Ended::BrokenLink(_)), "{ended:?}");

    let compiler = Compiler::start();
    let mut stream = compiler.link.open_stream();
    let named = stream.id() + 1;
    compiler.link.send(format!(
        r#"{{"type":"compile","stream":{named},"background":false}}"#
    ));
    // The compiler may be gone already.
    let _written = stream.write_blocking(Bytes::from_static(b"x"));
    let ended = compiler.ended();
    assert!(matches!(ended, Ended::BrokenLink(_)), "{ended:?}");
}

#[test]
fn a_component_that_is_cut_off_is_not_compiled() {
    let compiler = Compiler::start();
    let stream = compiler.link.open_stream();
    let id = stream.id();
    compiler.link.send(format!(
        r#"{{"type":"compile","stream":{id},"background":false}}"#
    ));
    drop(stream);
    let ended = compiler.ended();
    assert!(
        matches!(&ended, Ended::BrokenLink(why) if why.contains("cut off")),
        "{ended:?}"
    );
}
