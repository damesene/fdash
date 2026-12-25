//! Counterpart of the timing tests in `stream-transport.perf.test.ts`: file content is not encoded on
//! its way between processes. `pnpm test:perf` runs them, after everything else and alone.
//!
//! The limit is relative to a bare pipe, measured in the same run, so that it holds on slow machines
//! too. The fastest of several alternating runs is the cost of each way without that of other programs.

use std::io::{BufRead as _, BufReader, Read, Write};
#[cfg(unix)]
use std::os::{fd::OwnedFd, unix::net::UnixStream};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use fdash_json::Json;

use super::{ProcessSpec, example, executable, number, run, spec, start};

#[path = "../support/pattern.rs"]
mod pattern;

use pattern::{CHUNK, Pattern, pattern_at};

/// 1 GiB.
const CHUNKS: usize = 1024;
/// Longest time relative to a bare pipe (brief 15.2). To the parent the link needs about 1.0 times as long on
/// Windows and 1.5 on Linux, to the child 2.1 and up to 4.4, where `ALWAYS_ALLOWED` holds. The Node core
/// had 1.5, but its bare pipe was two to five times slower than this one.
const MAX_SLOWDOWN: f64 = 3.0;
/// 1 GiB may always take this long (ADR-0014). On Linux the bare way takes 80 to 270 ms, by the luck of where
/// the two processes run, and the link 240 to 570 ms on a busy machine. A copy that encoded every
/// part three times for nothing took 950 ms and more on both systems.
const ALWAYS_ALLOWED: Duration = Duration::from_millis(500);
/// For 1 GiB (brief 15.2).
const MAX_TIME: Duration = Duration::from_secs(30);

/// The example `pipe_peer` on bare pipes.
struct Bare {
    process: Child,
    input: Option<Box<dyn Write>>,
    output: Box<dyn Read>,
}

impl Bare {
    #[cfg(windows)]
    fn start(mode: &str, chunks: usize) -> Self {
        let mut command = Command::new(example("pipe_peer"));
        command.args([mode, &chunks.to_string()]);
        let command = command.stdin(Stdio::piped()).stdout(Stdio::piped());
        let mut process = command.spawn().expect("the process starts");
        let input = process.stdin.take().expect("a pipe");
        let output = process.stdout.take().expect("a pipe");
        Self {
            process,
            input: Some(Box::new(input)),
            output: Box::new(output),
        }
    }

    /// Over the socket pairs that the link has here: a pipe holds 64 KiB, less than a socket, and was three times
    /// slower than the link.
    #[cfg(unix)]
    fn start(mode: &str, chunks: usize) -> Self {
        let (input, child_input) = UnixStream::pair().expect("a socket pair");
        let (output, child_output) = UnixStream::pair().expect("a socket pair");
        let mut command = Command::new(example("pipe_peer"));
        command.args([mode, &chunks.to_string()]);
        command.stdin(Stdio::from(OwnedFd::from(child_input)));
        command.stdout(Stdio::from(OwnedFd::from(child_output)));
        Self {
            process: command.spawn().expect("the process starts"),
            input: Some(Box::new(input)),
            output: Box::new(output),
        }
    }

    fn write(&mut self, bytes: &[u8]) {
        let input = self.input.as_mut().expect("the input is open");
        input.write_all(bytes).expect("the process reads");
    }

    fn ended(mut self) {
        assert!(self.process.wait().expect("the process ends").success());
    }
}

fn bare_to_parent(chunks: usize) -> Duration {
    let mut child = Bare::start("send", chunks);
    let mut buffer = vec![0; CHUNK];
    let begin = Instant::now();
    child.write(b"s");
    let mut count = 0;
    loop {
        match child.output.read(&mut buffer).expect("the process writes") {
            0 => break,
            read => count += read,
        }
    }
    let time = begin.elapsed();
    assert_eq!(count, chunks * CHUNK);
    child.ended();
    time
}

fn bare_to_child(chunks: usize) -> Duration {
    let mut child = Bare::start("receive", 0);
    let ready = child.output.read_exact(&mut [0]);
    ready.expect("the process is ready");
    let chunk = Pattern::new().chunk(0);
    let begin = Instant::now();
    for _ in 0..chunks {
        child.write(&chunk);
    }
    child.input = None;
    let read_all = child.output.read_exact(&mut [0]);
    read_all.expect("the process read all");
    let time = begin.elapsed();
    child.ended();
    time
}

/// The same bytes as base64 in JSON messages, which the link must not do.
fn base64_to_parent(chunks: usize) -> Duration {
    let mut child = Bare::start("send-base64", chunks);
    let begin = Instant::now();
    child.write(b"s");
    let mut output = BufReader::with_capacity(CHUNK, &mut child.output);
    let (mut count, mut line) = (0, String::new());
    while output.read_line(&mut line).expect("a text") > 0 {
        let message = Json::parse(&line).expect("a message");
        let data = message.as_object().and_then(|object| object.get("base64"));
        let data = data.and_then(Json::as_text).expect("a text");
        let bytes = STANDARD.decode(data.as_str().expect("base64"));
        count += bytes.expect("base64").len();
        line.clear();
    }
    let time = begin.elapsed();
    assert_eq!(count, chunks * CHUNK);
    child.ended();
    time
}

fn link() -> ProcessSpec {
    ProcessSpec {
        args: vec!["link".to_owned()],
        ..spec(executable(example("pipe_peer")))
    }
}

fn link_to_parent() -> Duration {
    run(async {
        let mut child = start(&link());
        child.of_type("ready").await;
        let begin = Instant::now();
        child.send(&format!("{{\"chunks\":{CHUNKS}}}"));
        let mut stream = child.stream().await;
        let mut count = 0;
        while let Some(part) = stream.next().await {
            let part = part.expect("the stream goes on");
            let expected = [pattern_at(count), pattern_at(count + part.len() - 1)];
            assert_eq!([part.first(), part.last()], expected.each_ref().map(Some));
            count += part.len();
        }
        let time = begin.elapsed();
        assert_eq!(count, CHUNKS * CHUNK);
        time
    })
}

fn link_to_child() -> Duration {
    let pattern = Pattern::new();
    run(async {
        let mut child = start(&link());
        child.of_type("ready").await;
        let begin = Instant::now();
        let mut stream = child.started.process.open_stream();
        for index in 0..CHUNKS {
            let written = stream.write(pattern.chunk(index)).await;
            written.expect("the link is open");
        }
        stream.end().await.expect("the link is open");
        let received = child.of_type("received").await;
        let time = begin.elapsed();
        assert_eq!(received.get("intact"), Some(&Json::Bool(true)));
        let expected = f64::from(u32::try_from(CHUNKS * CHUNK).expect("a size"));
        assert!((number(&received, "bytes") - expected).abs() < 0.5);
        time
    })
}

/// The fastest of `rounds` runs of a way.
struct Measured {
    bare: Duration,
    tested: Duration,
}

impl Measured {
    #[expect(
        clippy::print_stderr,
        reason = "the measured values, for `--show-output`"
    )]
    fn new(rounds: u32, bare: impl Fn() -> Duration, tested: impl Fn() -> Duration) -> Self {
        let times = (0..rounds).map(|_| (bare(), tested()));
        let fastest = times.reduce(|(a, b), (c, d)| (a.min(c), b.min(d)));
        let (bare, tested) = fastest.expect("a run");
        let slowdown = tested.as_secs_f64() / bare.as_secs_f64();
        eprintln!("bare pipe {bare:.1?}, tested {tested:.1?}: {slowdown:.2} times");
        Self { bare, tested }
    }

    /// Whether the limit holds.
    fn near(&self, always_allowed: Duration) -> bool {
        self.tested < self.bare.mul_f64(MAX_SLOWDOWN).max(always_allowed)
    }
}

#[test]
#[ignore = "a timing test: `pnpm test:perf` runs it alone"]
fn moves_1_gib_from_child_to_parent_nearly_as_fast_as_a_bare_pipe() {
    let measured = Measured::new(3, || bare_to_parent(CHUNKS), link_to_parent);
    assert!(measured.near(ALWAYS_ALLOWED) && measured.tested < MAX_TIME);
}

#[test]
#[ignore = "a timing test: `pnpm test:perf` runs it alone"]
fn moves_1_gib_from_parent_to_child_nearly_as_fast_as_a_bare_pipe() {
    let measured = Measured::new(3, || bare_to_child(CHUNKS), link_to_child);
    assert!(measured.near(ALWAYS_ALLOWED) && measured.tested < MAX_TIME);
}

/// The negative control: the limit would notice an encoding.
#[test]
#[ignore = "a timing test: `pnpm test:perf` runs it alone"]
fn base64_in_json_messages_fails_the_same_limit() {
    let chunks = CHUNKS / 4;
    let measured = Measured::new(5, || bare_to_parent(chunks), || base64_to_parent(chunks));
    assert!(!measured.near(ALWAYS_ALLOWED / 4));
}
