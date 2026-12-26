//! The server: the shared core composition with the HTTP and WebSocket transport.

use std::io;
use std::net::IpAddr;
use std::process::ExitCode;

use fdash_adapters::config::unread_yaml;
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot};

use super::banner::write_banner;
use super::run_async::{end_core, run_async};
use super::start_core::{StartCoreOptions, StartedCore, start_core};
use super::stop_signals::StopSignals;
use crate::environment::{Environment, Installation};
use crate::http::{HttpOptions, serve};
use crate::static_files::WebApp;

pub(crate) fn run_server(environment: &Environment) -> ExitCode {
    run_async(serve_core(environment))
}

/// Serves until the process shall end and answers its exit code, or a text for the operator.
async fn serve_core(environment: &Environment) -> Result<u8, String> {
    let installation = environment.installation();
    let installation =
        installation.map_err(|error| format!("The installation cannot be found: {error}"))?;
    // A server without a place to write to runs as well.
    drop(write_banner(&mut io::stderr(), &installation.version));
    // A restart asks for its exit code when the core has ended.
    let (exit, mut exits) = mpsc::unbounded_channel();
    let started = start_core(StartCoreOptions {
        environment,
        installation: &installation,
        exit: Box::new(move |code| {
            // Nobody waits for it any more once the server ends by itself.
            let _ = exit.send(code);
        }),
        drives: None,
    });
    let started = started.await?;
    if let Some(warning) = unread_yaml(&installation.config_file) {
        started.logger.warn(&warning, []);
    }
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
    tokio::select! {
        code = end_core(&started) => Ok(code),
        // Whoever asks twice does not want to wait.
        _ = stops.next() => Ok(1),
    }
}

/// Serves the core on the configured address.
async fn open_transport(started: &StartedCore, installation: &Installation) -> Result<(), String> {
    let (server, logger) = (&started.config.server, &started.logger);
    let host = server.host.to_string_lossy();
    let port = u16::try_from(server.port).map_err(|_| "The port is too large".to_owned())?;
    let web = WebApp::load_for_start(installation.web_dir.as_deref())?;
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
