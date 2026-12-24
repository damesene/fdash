//! Counterpart of `apps/server/src/main.ts`: the shared core composition with the HTTP and WebSocket
//! transport.

use std::net::IpAddr;
use std::process::ExitCode;
use std::thread::available_parallelism;
use std::{io, pin};

use fdash_domain::DomainError;
use tokio::net::TcpListener;
use tokio::runtime;
use tokio::sync::{mpsc, oneshot};

use super::start_core::{StartCoreOptions, StartedCore, start_core};
use crate::environment::{Environment, Installation};
use crate::fail;
use crate::http::{HttpOptions, serve};
use crate::static_files::WebApp;

/// Requests wait for files and for the database on threads of their own, so few are enough.
const MOST_RUNTIME_THREADS: usize = 4;

pub(crate) fn run_server(environment: &Environment) -> ExitCode {
    let threads = available_parallelism().map_or(1, usize::from);
    let runtime = runtime::Builder::new_multi_thread()
        .worker_threads(threads.min(MOST_RUNTIME_THREADS))
        .enable_all()
        .build();
    let runtime = match runtime {
        Ok(runtime) => runtime,
        Err(error) => return fail(1, &format!("The server cannot start its threads: {error}")),
    };
    let ended = runtime.block_on(serve_core(environment));
    // A thread that hangs in a file call must not hold the end of the process.
    runtime.shutdown_background();
    match ended {
        Ok(code) => ExitCode::from(code),
        Err(reason) => fail(1, &reason),
    }
}

/// Serves until the process shall end and answers its exit code, or a text for the operator.
async fn serve_core(environment: &Environment) -> Result<u8, String> {
    let installation = environment.installation();
    let installation =
        installation.map_err(|error| format!("The installation cannot be found: {error}"))?;
    // A restart asks for its exit code when the core has ended.
    let (exit, mut exits) = mpsc::unbounded_channel();
    let started = start_core(StartCoreOptions {
        environment,
        installation: &installation,
        exit: Box::new(move |code| {
            // Nobody waits for it any more once the server ends by itself.
            let _ = exit.send(code);
        }),
    });
    let started = started.await?;
    if let Err(reason) = open_transport(&started, &installation).await {
        drop(started.shutdown().await);
        return Err(reason);
    }
    let mut stops = StopSignals::new().map_err(|error| format!("No signals: {error}"))?;
    let signal = tokio::select! {
        Some(code) = exits.recv() => return Ok(code),
        signal = stops.next() => signal,
    };
    started
        .logger
        .info("Shutting down", [("signal", signal.into())]);
    let shutdown = pin::pin!(started.shutdown());
    let ended: Result<(), DomainError> = tokio::select! {
        ended = shutdown => ended,
        // Whoever asks twice does not want to wait.
        _ = stops.next() => return Ok(1),
    };
    Ok(match ended {
        Ok(()) => 0,
        Err(error) => {
            let reason = [("error", error.message.into())];
            started.logger.error("Shutdown failed", reason);
            1
        }
    })
}

/// Serves the core on the configured address.
async fn open_transport(started: &StartedCore, installation: &Installation) -> Result<(), String> {
    let (server, logger) = (&started.config.server, &started.logger);
    let host = server.host.to_string_lossy();
    let port = u16::try_from(server.port).map_err(|_| "The port is too large".to_owned())?;
    let web = match &installation.web_dir {
        Some(folder) => WebApp::load(folder).map_err(|error| {
            let folder = folder.display();
            format!("The web app in {folder} cannot be read: {error}")
        })?,
        None => None,
    };
    if !is_loopback(&host) {
        logger.warn(
            "fdash has no authentication and listens on a non-loopback address. It must only be \
             reachable through a reverse proxy that authenticates users (for example Authelia). Never \
             publish its port directly.",
            [("host", host.as_ref().into())],
        );
    }
    if server.public_url.is_none() {
        logger.warn(
            "server.publicUrl is not set; the Origin check compares against the Host header.",
            [],
        );
    }
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    let listener = TcpListener::bind((bare, port)).await;
    let listener = listener.map_err(|error| format!("Cannot listen on {host}:{port}: {error}"))?;
    let options = HttpOptions {
        public_url: server.public_url.as_ref().map(|url| url.to_string()),
        web,
        ..HttpOptions::default()
    };
    let (stop, stopped) = oneshot::channel::<()>();
    let serving = serve(listener, started.api.clone(), options, async {
        drop(stopped.await);
    });
    let serving = tokio::spawn(serving);
    started.on_shutdown(Box::new(move || {
        drop(stop);
        // Its last request has ended when the task has.
        Box::pin(async { drop(serving.await) })
    }));
    let roots = u32::try_from(started.config.roots.len()).unwrap_or(u32::MAX);
    logger.info(
        "fdash started",
        [
            ("host", host.as_ref().into()),
            ("port", u32::from(port).into()),
            ("roots", roots.into()),
        ],
    );
    Ok(())
}

/// The signals that end the server.
struct StopSignals {
    #[cfg(unix)]
    terminate: tokio::signal::unix::Signal,
    #[cfg(unix)]
    interrupt: tokio::signal::unix::Signal,
    #[cfg(windows)]
    close: tokio::signal::windows::CtrlBreak,
    #[cfg(windows)]
    interrupt: tokio::signal::windows::CtrlC,
}

#[cfg(unix)]
impl StopSignals {
    fn new() -> io::Result<Self> {
        use tokio::signal::unix::{SignalKind, signal};
        Ok(Self {
            terminate: signal(SignalKind::terminate())?,
            interrupt: signal(SignalKind::interrupt())?,
        })
    }

    async fn next(&mut self) -> &'static str {
        tokio::select! {
            _ = self.terminate.recv() => "SIGTERM",
            _ = self.interrupt.recv() => "SIGINT",
        }
    }
}

/// Windows has no `SIGTERM`; Ctrl+Break is what one console process can send another.
#[cfg(windows)]
impl StopSignals {
    fn new() -> io::Result<Self> {
        use tokio::signal::windows::{ctrl_break, ctrl_c};
        Ok(Self {
            close: ctrl_break()?,
            interrupt: ctrl_c()?,
        })
    }

    async fn next(&mut self) -> &'static str {
        tokio::select! {
            _ = self.close.recv() => "SIGBREAK",
            _ = self.interrupt.recv() => "SIGINT",
        }
    }
}

/// Whether only this machine reaches the address.
fn is_loopback(host: &str) -> bool {
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    bare.eq_ignore_ascii_case("localhost")
        || bare
            .parse::<IpAddr>()
            .is_ok_and(|address| address.to_canonical().is_loopback())
}

#[cfg(test)]
mod tests {
    use super::is_loopback;

    #[test]
    fn only_the_addresses_of_this_machine_are_loopback() {
        for host in [
            "localhost",
            "LOCALHOST",
            "127.0.0.1",
            "127.9.9.9",
            "::1",
            "[::1]",
            "::ffff:127.0.0.1",
        ] {
            assert!(is_loopback(host), "{host}");
        }
        for host in [
            "0.0.0.0",
            "::",
            "192.168.1.2",
            "example.org",
            "127.example.org",
        ] {
            assert!(!is_loopback(host), "{host}");
        }
    }
}
