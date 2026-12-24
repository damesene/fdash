//! The renditions plugin on files, each in an instance of its own, without a core: how large the plugin's memory
//! grew and what it made. No times. Usage: render_files <component> <longer edge> <folder for the results> <files>

use std::path::Path;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::{env, fs, thread};

use async_trait::async_trait;
use bytes::Bytes;
use fdash_application::ports::{
    Held, IncomingStream, LinkClosed, LinkEvent, MessageTransport, OutgoingStream, StreamError,
};
use fdash_contracts::Json;
use fdash_wasm_host_trial::limits::{Limits, engine};
use fdash_wasm_host_trial::plugin::serve;
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};
use wasmtime::component::Component;

type Written = Arc<Mutex<Vec<u8>>>;

#[derive(Debug)]
struct ToCore {
    sent: Mutex<Sender<Json>>,
    written: Written,
}

impl MessageTransport for ToCore {
    fn send(&self, message: String) -> bool {
        let message = Json::parse(&message).expect("the plugin process sends JSON");
        self.sent
            .lock()
            .is_ok_and(|sent| sent.send(message).is_ok())
    }
    fn wait_until_sent(&self) -> bool {
        true
    }
    fn open_stream(&self) -> Box<dyn OutgoingStream> {
        Box::new(Collected(Arc::clone(&self.written)))
    }
    fn close(&self) {}
}

#[derive(Debug)]
struct Collected(Written);

#[async_trait]
impl OutgoingStream for Collected {
    fn id(&self) -> u32 {
        1
    }
    async fn write(&mut self, chunk: Bytes) -> Result<(), LinkClosed> {
        self.write_blocking(chunk)
    }
    fn write_blocking(&mut self, chunk: Bytes) -> Result<(), LinkClosed> {
        self.0.lock().expect("one writer").extend_from_slice(&chunk);
        Ok(())
    }
    async fn end(self: Box<Self>) -> Result<(), LinkClosed> {
        Ok(())
    }
    fn end_blocking(self: Box<Self>) -> Result<(), LinkClosed> {
        Ok(())
    }
}

#[derive(Debug)]
struct Piece(u32, Option<Bytes>);

#[async_trait]
impl IncomingStream for Piece {
    fn id(&self) -> u32 {
        self.0
    }
    async fn next(&mut self) -> Option<Result<Bytes, StreamError>> {
        self.next_blocking()
    }
    fn next_blocking(&mut self) -> Option<Result<Bytes, StreamError>> {
        self.1.take().map(Ok)
    }
}

fn number(message: &Json, path: &[&str]) -> Option<usize> {
    let found = path.iter().try_fold(message, |value, name| {
        value.as_object().and_then(|object| object.get(name))
    });
    found?.to_text().parse().ok()
}

/// The number of the one call.
const ASKED: usize = 7_000_000;

/// The core: asks for the rendition, answers `source.read` with a stream of the piece asked for, and ends the link
/// after the plugin's answer.
fn answer_reads(
    ask: &str,
    picture: &Bytes,
    requests: &Receiver<Json>,
    events: &UnboundedSender<LinkEvent>,
) -> Option<Json> {
    let say = |text: &str| {
        let message = LinkEvent::Message(Json::parse(text).expect("JSON"), Held::default());
        events.send(message).ok()
    };
    say(ask)?;
    loop {
        let request = requests.recv().ok()?;
        let Some(id) = number(&request, &["id"]) else {
            continue;
        };
        if id == ASKED {
            return Some(request);
        }
        let at = number(&request, &["params", "offset"]).unwrap_or(0);
        let length = number(&request, &["params", "length"]).unwrap_or(0);
        let stream = u32::try_from(id).expect("a small id") * 2;
        let piece = picture.slice(at..(at + length).min(picture.len()));
        say(&format!(
            r#"{{"jsonrpc":"2.0","id":{id},"result":{stream}}}"#
        ))?;
        let piece = LinkEvent::Stream(Box::new(Piece(stream, Some(piece))));
        events.send(piece).ok()?;
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let [component, edge, results, files @ ..] = args.as_slice() else {
        panic!("Usage: render_files <component> <longer edge> <folder for the results> <files>");
    };
    fs::create_dir_all(results).expect("the folder for the results");
    let engine = engine().expect("an engine");
    let component = fs::read(component).expect("the component");
    let component = Component::from_binary(&engine, &component).expect("a component");
    println!("edge {edge}: memory in MiB, WebP in bytes, size");
    for file in files {
        let picture = Bytes::from(fs::read(file).expect("the picture"));
        let written = Written::default();
        let (sent, requests) = channel();
        let (events, arriving) = unbounded_channel();
        let transport = Box::new(ToCore {
            sent: Mutex::new(sent),
            written: Arc::clone(&written),
        });
        let size = picture.len();
        let ask = format!(
            r#"{{"id":{ASKED},"method":"renditions.render","params":{{"call":{{"id":{ASKED},"caller":{{"userId":"owner","displayName":"Owner"}}}},"request":{{"renditionId":"image","sourceName":{{"tag":"text","val":"f"}},"source":1,"sourceSize":{size},"maxEdge":{edge},"formats":["webp"]}}}}}}"#
        );
        let core = thread::spawn(move || answer_reads(&ask, &picture, &requests, &events));
        let serving = serve(
            &engine,
            || Ok(component.clone()),
            Limits::default(),
            transport,
            arriving,
        );
        let runtime = tokio::runtime::Builder::new_current_thread().build();
        let ended = runtime.expect("a runtime").block_on(serving);
        let answer = core.join().expect("the core ends");
        let name = Path::new(file)
            .file_name()
            .expect("a name")
            .to_string_lossy();
        let memory = match ended {
            Ok(bytes) => bytes.div_ceil(1 << 20),
            Err(trap) => {
                println!("{name:<24} trap: {trap:#}");
                continue;
            }
        };
        let answer = answer.expect("an answer");
        if let Some(width) = number(&answer, &["result", "width"]) {
            let written = written.lock().expect("the plugin is done");
            let result = Path::new(results).join(format!("{name}.{edge}.webp"));
            fs::write(result, &*written).expect("the result is written");
            let height = number(&answer, &["result", "height"]).unwrap_or(0);
            println!(
                "{name:<24} {memory:>4} {:>8} {width}x{height}",
                written.len()
            );
        } else {
            println!("{name:<24} {memory:>4} refused: {}", answer.to_text());
        }
    }
}
