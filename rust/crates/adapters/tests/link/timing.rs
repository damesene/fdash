//! Counterpart of the timing tests in `stream-transport.perf.test.ts`: file content is not encoded on
//! its way between processes. `pnpm test:perf` runs them, after everything else and alone.
//!
//! The limit is relative to a bare pipe, measured in the same run, so that it holds on slow machines
//! too. The fastest of several alternating runs is the cost of each way without that of other programs.

use std::io::{BufRead as _, BufReader, Read as _, Write as _};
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
/// Longest time relative to a bare pipe; never loosen it (docs/testing.md "Timing tests").
const MAX_SLOWDOWN: f64 = 1.5;

/// The example `pipe_peer` on bare pipes.
fn bare(mode: &str, chunks: usize) -> Child {
    let mut command = Command::new(example("pipe_peer"));
    command.args([mode, &chunks.to_string()]);
    let command = command.stdin(Stdio::piped()).stdout(Stdio::piped());
    command.spawn().expect("the process starts")
}

fn ended(mut child: Child) {
    assert!(child.wait().expect("the process ends").success());
}

fn bare_to_parent(chunks: usize) -> Duration {
    let mut child = bare("send", chunks);
    let mut output = child.stdout.take().expect("a pipe");
    let mut buffer = vec![0; CHUNK];
    let begin = Instant::now();
    let mut input = child.stdin.take().expect("a pipe");
    input.write_all(b"s").expect("the process reads");
    let mut count = 0;
    loop {
        match output.read(&mut buffer).expect("the process writes") {
            0 => break,
            read => count += read,
        }
    }
    let time = begin.elapsed();
    assert_eq!(count, chunks * CHUNK);
    ended(child);
    time
}

fn bare_to_child(chunks: usize) -> Duration {
    let mut child = bare("receive", 0);
    let mut output = child.stdout.take().expect("a pipe");
    let mut input = child.stdin.take().expect("a pipe");
    output.read_exact(&mut [0]).expect("the process is ready");
    let chunk = Pattern::new().chunk(0);
    let begin = Instant::now();
    for _ in 0..chunks {
        input.write_all(&chunk).expect("the process reads");
    }
    drop(input);
    output.read_exact(&mut [0]).expect("the process read all");
    let time = begin.elapsed();
    ended(child);
    time
}

/// The same bytes as base64 in JSON messages, which the link must not do.
fn base64_to_parent(chunks: usize) -> Duration {
    let mut child = bare("send-base64", chunks);
    let mut output = BufReader::with_capacity(CHUNK, child.stdout.take().expect("a pipe"));
    let begin = Instant::now();
    let mut input = child.stdin.take().expect("a pipe");
    input.write_all(b"s").expect("the process reads");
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
    ended(child);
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

/// How many times slower `tested` is than `bare`, by the fastest of `rounds` runs of each.
#[expect(
    clippy::print_stderr,
    reason = "the measured values, for `--show-output`"
)]
fn slowdown(rounds: u32, bare: impl Fn() -> Duration, tested: impl Fn() -> Duration) -> f64 {
    let times = (0..rounds).map(|_| (bare(), tested()));
    let fastest = times.reduce(|(a, b), (c, d)| (a.min(c), b.min(d)));
    let (bare, tested) = fastest.expect("a run");
    let slowdown = tested.as_secs_f64() / bare.as_secs_f64();
    eprintln!("bare pipe {bare:.1?}, tested {tested:.1?}: {slowdown:.2} times");
    slowdown
}

#[test]
#[ignore = "a timing test: `pnpm test:perf` runs it alone"]
fn moves_1_gib_from_child_to_parent_nearly_as_fast_as_a_bare_pipe() {
    let slowdown = slowdown(3, || bare_to_parent(CHUNKS), link_to_parent);
    assert!(slowdown < MAX_SLOWDOWN, "{slowdown:.2} times slower");
}

#[test]
#[ignore = "a timing test: `pnpm test:perf` runs it alone"]
fn moves_1_gib_from_parent_to_child_nearly_as_fast_as_a_bare_pipe() {
    let slowdown = slowdown(3, || bare_to_child(CHUNKS), link_to_child);
    assert!(slowdown < MAX_SLOWDOWN, "{slowdown:.2} times slower");
}

/// The negative control: the limit would notice an encoding.
#[test]
#[ignore = "a timing test: `pnpm test:perf` runs it alone"]
fn base64_in_json_messages_fails_the_same_limit() {
    let chunks = CHUNKS / 4;
    let slowdown = slowdown(5, || bare_to_parent(chunks), || base64_to_parent(chunks));
    assert!(slowdown > MAX_SLOWDOWN, "only {slowdown:.2} times slower");
}
