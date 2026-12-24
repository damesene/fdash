//! Measures a link between this core and a child, by hand and on a quiet machine: the start of a child until
//! its first message, a message there and back, alone and beside a stream, and bytes in both directions.
//! Built with `--release`; `link_speed <link_peer> [<binary-peer.mjs>]` prints a line for each child:
//!
//! ```text
//! cargo run --release -p fdash-adapters --example link_speed -- target/release/examples/link_peer
//! ```

#![expect(
    clippy::disallowed_methods,
    reason = "a program that measures the real time"
)]

use std::error::Error;
use std::time::{Duration, Instant};

use bytes::Bytes;
use fdash_adapters::process::ChildProcessLauncher;
use fdash_application::ports::{
    IncomingStream, KillSignal, LinkEvent, ProcessLauncher as _, ProcessSpec, Program,
    StartedProcess,
};
use fdash_json::Json;

type Outcome<T> = Result<T, Box<dyn Error>>;

const STARTS: usize = 30;
const ROUND_TRIPS: usize = 2_000;
const CHUNK: usize = 1 << 20;
const STREAM: usize = 1 << 30;

struct Peer {
    started: StartedProcess,
}

impl Drop for Peer {
    fn drop(&mut self) {
        self.started.process.kill(KillSignal::Kill);
    }
}

fn is_type(message: &Json, name: &str) -> bool {
    let kind = message.as_object().and_then(|object| object.get("type"));
    kind == Some(&Json::from(name))
}

impl Peer {
    fn start(program: &Program) -> Outcome<Self> {
        let launcher = ChildProcessLauncher::new("node".into(), std::env::vars_os().collect());
        let started = launcher.spawn(&ProcessSpec {
            program: program.clone(),
            args: Vec::new(),
            env: Vec::new(),
            same_group: false,
        });
        let started = started.map_err(|error| error.message)?;
        Ok(Self { started })
    }

    async fn message(&mut self, name: &str) -> Outcome<()> {
        loop {
            match self.started.events.recv().await {
                Some(LinkEvent::Message(message, _)) if is_type(&message, name) => return Ok(()),
                Some(LinkEvent::Message(..)) => {}
                _ => return Err("the link ended".into()),
            }
        }
    }

    async fn stream(&mut self) -> Outcome<Box<dyn IncomingStream>> {
        loop {
            match self.started.events.recv().await {
                Some(LinkEvent::Stream(stream)) => return Ok(stream),
                Some(LinkEvent::Message(..)) => {}
                _ => return Err("the link ended".into()),
            }
        }
    }

    /// The median and the 99th percentile of a message that comes back.
    async fn round_trips(&mut self, count: usize) -> Outcome<(Duration, Duration)> {
        let mut times = Vec::new();
        for _ in 0..count {
            let begin = Instant::now();
            self.started
                .process
                .send(r#"{"type":"progress","bytes":1234567}"#.to_owned());
            self.message("echo").await?;
            times.push(begin.elapsed());
        }
        times.sort_unstable();
        Ok((at(&times, 50), at(&times, 99)))
    }
}

fn at(sorted: &[Duration], percent: usize) -> Duration {
    let index = sorted.len().saturating_sub(1) * percent / 100;
    sorted.get(index).copied().unwrap_or_default()
}

async fn read_all(stream: &mut dyn IncomingStream) -> Outcome<usize> {
    let mut count = 0;
    while let Some(part) = stream.next().await {
        count += part.map_err(|error| error.to_string())?.len();
    }
    Ok(count)
}

async fn measure(program: &Program) -> Outcome<String> {
    let mut starts = Vec::new();
    for _ in 0..STARTS {
        let begin = Instant::now();
        let mut peer = Peer::start(program)?;
        peer.message("ready").await?;
        starts.push(begin.elapsed());
    }
    starts.sort_unstable();

    let mut peer = Peer::start(program)?;
    peer.message("ready").await?;
    let alone = peer.round_trips(ROUND_TRIPS).await?;

    let ask = format!(r#"{{"type":"send","bytes":{STREAM}}}"#);
    peer.started.process.send(ask.clone());
    let mut stream = peer.stream().await?;
    let begin = Instant::now();
    if read_all(&mut *stream).await? != STREAM {
        return Err("bytes are missing".into());
    }
    let to_parent = begin.elapsed();

    let mut stream = peer.started.process.open_stream();
    let begin = Instant::now();
    let chunk = Bytes::from(vec![0; CHUNK]);
    for _ in 0..STREAM / CHUNK {
        let written = stream.write(chunk.clone()).await;
        written.map_err(|error| error.to_string())?;
    }
    let ended = stream.end().await;
    ended.map_err(|error| error.to_string())?;
    peer.message("received").await?;
    let to_child = begin.elapsed();

    peer.started.process.send(ask);
    let mut stream = peer.stream().await?;
    let reading = tokio::spawn(async move { while let Some(Ok(_)) = stream.next().await {} });
    let mut beside = Vec::new();
    while !reading.is_finished() {
        beside.push(peer.round_trips(1).await?.0);
    }
    beside.sort_unstable();

    Ok(format!(
        "start {:.1?} (p99 {:.1?}); message {:.1?} (p99 {:.1?}), beside a stream {:.1?} (p99 {:.1?}); 1 GiB to the parent {to_parent:.2?}, to the child {to_child:.2?}",
        at(&starts, 50),
        at(&starts, 99),
        alone.0,
        alone.1,
        at(&beside, 50),
        at(&beside, 99),
    ))
}

#[tokio::main(flavor = "current_thread")]
#[expect(clippy::print_stdout, reason = "its result")]
async fn main() -> Outcome<()> {
    for path in std::env::args().skip(1) {
        let path = std::path::absolute(path)?;
        let text = path.to_str().ok_or("a readable path")?.to_owned();
        let program = if path.extension().is_some_and(|extension| extension == "mjs") {
            Program::Node {
                entry: text,
                runtime_args: vec!["--conditions=@fdash-app/source".to_owned()],
                permissions: None,
            }
        } else {
            Program::Executable(text)
        };
        println!("{}: {}", path.display(), measure(&program).await?);
    }
    Ok(())
}
