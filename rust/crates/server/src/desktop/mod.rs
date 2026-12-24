//! Counterpart of `apps/desktop/src/core/core-main.ts`: the core of the desktop app, a child process that
//! reaches the app only through the link and ends with it (ADR-0041). It opens no port.

mod first_config;

use std::path::{self, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;
use std::{env, io};

use fdash_adapters::process::{ParentTransport, UnreadLimit, connect_to_parent_with};
use fdash_application::ports::{LinkEvent, LinkEvents, MessageTransport as _};
use fdash_contracts::{
    Contract as _, DesktopLinkClientMessage, DesktopLinkClientMessageStart, DesktopLinkCoreMessage,
    DesktopLinkCoreMessageFailed, DesktopLinkCoreMessageReady, LINK_STREAM_WINDOW_BYTES, Wire as _,
};
use fdash_json::WireText;
use fdash_os::process::CHANNEL_FD_VARIABLE;
use tokio::sync::mpsc;
use tokio::time::timeout;

use self::first_config::ensure_config;
use crate::composition::{
    StartCoreOptions, StartedCore, StopSignals, end_core, run_async, start_core,
};
use crate::environment::{Environment, Installation};
use crate::{EXIT_USAGE, fail};

/// How long the last messages may take to reach the app before the process ends anyway.
const EXIT_GRACE: Duration = Duration::from_secs(2);
/// How long the core may take to end. The app kills it after the same time, but an app that is gone cannot.
const SHUTDOWN_LIMIT: Duration = Duration::from_secs(10);
/// The longest `message` of `failed`, in UTF-16 units.
const FAILED_MAX_LENGTH: usize = 10_000;

pub(crate) fn run_desktop(environment: &Environment) -> ExitCode {
    let channel = environment.get(CHANNEL_FD_VARIABLE);
    let limit = UnreadLimit::PerStream(LINK_STREAM_WINDOW_BYTES);
    let link =
        channel.and_then(|descriptor| connect_to_parent_with(descriptor.to_str()?, limit).ok());
    let Some((transport, events)) = link else {
        let reason =
            "The core of the fdash desktop app must be started by the app (no IPC channel)";
        return fail(EXIT_USAGE, &reason);
    };
    let transport = Arc::new(transport);
    let code = run_async(serve_app(&transport, events, environment));
    transport.close_and_wait(EXIT_GRACE);
    code
}

/// Serves the app until the process shall end and answers its exit code, or a text for the log.
async fn serve_app(
    transport: &Arc<ParentTransport>,
    mut events: LinkEvents,
    environment: &Environment,
) -> Result<u8, String> {
    let start = match next_message(&mut events).await? {
        Some(DesktopLinkClientMessage::Start(start)) => start,
        Some(_) => return Err("The app must begin with what the core needs to start".to_owned()),
        // The app ended before it needed a core.
        None => return Ok(0),
    };
    let version = start.version.clone();
    let (exit, mut exits) = mpsc::unbounded_channel();
    let exit = Box::new(move |code| {
        // Nobody waits for it any more once the core ends by itself.
        let _ = exit.send(code);
    });
    let started = match start_for(start, environment, exit).await {
        Ok(started) => started,
        Err(reason) => {
            let message = shortened(&reason).into();
            tell(
                transport,
                &DesktopLinkCoreMessage::Failed(DesktopLinkCoreMessageFailed { message }),
            );
            return Err(reason);
        }
    };
    let mut stops = StopSignals::new().map_err(|error| format!("No signals: {error}"))?;
    tell(
        transport,
        &DesktopLinkCoreMessage::Ready(DesktopLinkCoreMessageReady { version }),
    );
    let roots = u32::try_from(started.config.roots.len()).unwrap_or(u32::MAX);
    let logger = &started.logger;
    logger.info("fdash desktop core started", [("roots", roots.into())]);
    let reason = tokio::select! {
        Some(code) = exits.recv() => return Ok(code),
        signal = stops.next() => signal.to_owned(),
        ended = until_the_app_ends_it(&mut events) => match ended {
            Ok(reason) => reason.to_owned(),
            Err(reason) => reason,
        },
    };
    logger.info("Shutting down", [("reason", reason.into())]);
    tokio::select! {
        ended = timeout(SHUTDOWN_LIMIT, end_core(&started)) => Ok(ended.unwrap_or(1)),
        // Whoever asks twice does not want to wait.
        _ = stops.next() => Ok(1),
    }
}

/// Starts the core with what the app said. The error is for the user.
async fn start_for(
    start: DesktopLinkClientMessageStart,
    environment: &Environment,
    exit: Box<dyn Fn(u8) + Send + Sync>,
) -> Result<StartedCore, String> {
    let home = text(start.home_dir.clone())?;
    let installation = installation(start)?;
    let config = &installation.config_file;
    ensure_config(config, &home)
        .map_err(|error| format!("{} cannot be written: {error}", config.display()))?;
    start_core(StartCoreOptions {
        environment: &environment.for_desktop(),
        installation: &installation,
        exit,
    })
    .await
}

fn installation(start: DesktopLinkClientMessageStart) -> Result<Installation, String> {
    let not_found = |error: io::Error| format!("The installation cannot be found: {error}");
    let folder = |given: WireText| path::absolute(text(given)?).map_err(not_found);
    let app_dir = folder(start.app_dir)?;
    Ok(Installation {
        config_file: folder(start.state_dir)?.join("fdash.yaml"),
        builtin_plugins_dir: app_dir.join("plugins"),
        plugin_host_entry: app_dir.join("apps/plugin-host/dist/main.js"),
        web_dir: Some(app_dir.join("apps/web/dist")),
        app_dir,
        node: PathBuf::from(text(start.node)?),
        worker: env::current_exe().map_err(not_found)?,
        version: text(start.version)?,
    })
}

fn text(given: WireText) -> Result<String, String> {
    let refused = |text: WireText| format!("{} is not valid Unicode", text.to_string_lossy());
    given.into_string().map_err(refused)
}

/// Answers why the core shall end.
async fn until_the_app_ends_it(events: &mut LinkEvents) -> Result<&'static str, String> {
    loop {
        match next_message(events).await? {
            Some(DesktopLinkClientMessage::Shutdown) => return Ok("the app asked"),
            None => return Ok("the app is gone"),
            // Windows and the `fdash:` scheme are served by the next steps of docs/progress/rust-desktop.md.
            Some(_) => {}
        }
    }
}

/// The app's next message; nothing when the link has closed.
async fn next_message(events: &mut LinkEvents) -> Result<Option<DesktopLinkClientMessage>, String> {
    loop {
        match events.recv().await {
            Some(LinkEvent::Message(message)) => {
                let message = DesktopLinkClientMessage::parse(message);
                // Both ends come in one package, so this is a bug.
                return message.map(Some).map_err(|error| {
                    format!("The app sent a message the core does not know: {error:?}")
                });
            }
            Some(LinkEvent::Stream(_)) => {}
            Some(LinkEvent::Disconnected | LinkEvent::Exited(_)) | None => return Ok(None),
        }
    }
}

fn tell(transport: &ParentTransport, message: &DesktopLinkCoreMessage) {
    // An app that is gone is told by the link's own event.
    let _sent = transport.send(message.to_json_text());
}

/// The beginning of `reason` that fits into `failed`.
fn shortened(reason: &str) -> &str {
    let mut units = 0;
    let end = reason.char_indices().find(|(_, character)| {
        units += character.len_utf16();
        units > FAILED_MAX_LENGTH
    });
    end.and_then(|(end, _)| reason.get(..end)).unwrap_or(reason)
}

#[cfg(test)]
mod tests {
    use super::{FAILED_MAX_LENGTH, shortened};

    #[test]
    fn a_long_reason_is_cut_between_characters() {
        assert_eq!(shortened("short"), "short");
        let exact = "x".repeat(FAILED_MAX_LENGTH);
        assert_eq!(shortened(&exact), exact);
        let long = format!("x{}", "😀".repeat(FAILED_MAX_LENGTH));
        let cut = shortened(&long).encode_utf16().count();
        assert_eq!(cut, FAILED_MAX_LENGTH - 1);
    }
}
