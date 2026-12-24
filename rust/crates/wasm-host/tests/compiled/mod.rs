//! No counterpart: compiles components for the tests, over a link as the core does.

use std::sync::OnceLock;
use std::thread;

use bytes::Bytes;
use fdash_application::ports::{IncomingStream, LinkEvent, LinkEvents, MessageTransport as _};
use fdash_application::testing::{InMemoryTransport, transport_pair};
use fdash_wasm_host::{Ended, run_compiler};

/// The committed test plugin.
pub(crate) const TEST_PLUGIN: &[u8] =
    include_bytes!("../../../../../tooling/wasm-test-plugin/plugin.wasm");

/// A running compiler with its link.
pub(crate) struct Compiler {
    pub(crate) link: InMemoryTransport,
    pub(crate) said: LinkEvents,
    process: thread::JoinHandle<Ended>,
}

impl Compiler {
    pub(crate) fn start() -> Self {
        let [(link, said), (own, events)] = transport_pair();
        let process = thread::spawn(move || run_compiler(&own, events));
        Self {
            link,
            said,
            process,
        }
    }

    pub(crate) fn ask(&self, component: &'static [u8]) {
        let mut stream = self.link.open_stream();
        let id = stream.id();
        self.link.send(format!(
            r#"{{"type":"compile","stream":{id},"background":true}}"#
        ));
        stream
            .write_blocking(Bytes::from_static(component))
            .unwrap();
        stream.end_blocking().unwrap();
    }

    /// The message of the answer with the bytes of its stream.
    pub(crate) fn answer(&mut self) -> (String, Vec<u8>) {
        let (mut message, mut stream) = (None, None);
        loop {
            match self.said.blocking_recv().unwrap() {
                LinkEvent::Message(said, ..) => message = Some(said.to_text()),
                LinkEvent::Stream(arrived) => stream = Some(arrived),
                event => panic!("{event:?}"),
            }
            if let Some(message) = &message
                && (stream.is_some() || message.contains("failed"))
            {
                return (message.clone(), stream.map_or_else(Vec::new, read));
            }
        }
    }

    pub(crate) fn ended(self) -> Ended {
        self.process.join().unwrap()
    }
}

fn read(mut stream: Box<dyn IncomingStream>) -> Vec<u8> {
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next_blocking() {
        bytes.extend_from_slice(&chunk.unwrap());
    }
    bytes
}

pub(crate) fn compiled(component: &'static [u8]) -> Vec<u8> {
    let mut compiler = Compiler::start();
    compiler.ask(component);
    let (_, code) = compiler.answer();
    compiler.link.close();
    assert_eq!(compiler.ended(), Ended::LinkClosed);
    code
}

/// The test plugin, compiled once.
pub(crate) fn test_plugin() -> &'static [u8] {
    static COMPILED: OnceLock<Vec<u8>> = OnceLock::new();
    COMPILED.get_or_init(|| compiled(TEST_PLUGIN))
}
