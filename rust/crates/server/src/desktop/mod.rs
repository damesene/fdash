//! The core of the desktop app, a child process that reaches the app only through the link and ends with it
//! (ADR-0041). It opens no port.

mod app_link;
mod app_server;
mod first_config;
mod scheme;
mod window;

use std::io::Write as _;
use std::path::{self, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;
use std::{env, io};

use fdash_adapters::config::unread_yaml;
use fdash_adapters::process::connect_to_parent;
use fdash_adapters::vfs::SystemDrives;
use fdash_application::ports::{IncomingStream, LinkEvent, LinkEvents, MessageTransport};
use fdash_contracts::{
    Contract as _, DesktopLinkClientMessage, DesktopLinkClientMessageStart, DesktopLinkCoreMessage,
    DesktopLinkCoreMessageFailed, DesktopLinkCoreMessageReady,
};
use fdash_json::WireText;
use fdash_os::process::close_inherited_files;
use tokio::runtime::Handle;
use tokio::sync::mpsc;
use tokio::time::timeout;

use self::app_link::AppLink;
use self::app_server::AppServer;
use self::first_config::ensure_config;
use crate::composition::{
    StartCoreOptions, StartedCore, StopSignals, end_core, run_async, start_core,
};
use crate::environment::{Environment, Installation};
use crate::static_files::WebApp;
use crate::{EXIT_USAGE, fail};

/// How long the last messages may take to reach the app before the process ends anyway.
const EXIT_GRACE: Duration = Duration::from_secs(2);
/// How long the core may take to end. The app kills it after the same time, but an app that is gone cannot.
const SHUTDOWN_LIMIT: Duration = Duration::from_secs(10);
/// The longest `message` of `failed`, in UTF-16 units.
const FAILED_MAX_LENGTH: usize = 10_000;

pub(crate) fn run_desktop(environment: &Environment) -> ExitCode {
    if let Err(error) = close_inherited_files() {
        // The core works with them; they only stay open as long as it runs.
        drop(writeln!(
            io::stderr(),
            "The files of the app stay open in its core: {error}"
        ));
    }
    // The app shows the drives, and one may be empty. The workers inherit it.
    #[cfg(windows)]
    fdash_os::process::no_error_dialogs();
    let (transport, events) = match connect_to_parent() {
        Ok(connected) => connected,
        Err(error) => {
            let reason =
                format!("The core of the fdash desktop app must be started by the app: {error}");
            return fail(EXIT_USAGE, &reason);
        }
    };
    let transport = Arc::new(transport);
    let link: Arc<dyn MessageTransport> = Arc::clone(&transport) as _;
    let code = run_async(serve_app(link, events, environment));
    transport.close_and_wait(EXIT_GRACE);
    code
}

/// Serves the app until the process shall end and answers its exit code, or a text for the log.
async fn serve_app(
    transport: Arc<dyn MessageTransport>,
    mut events: LinkEvents,
    environment: &Environment,
) -> Result<u8, String> {
    let link = Arc::new(AppLink::new(transport, Handle::current()));
    let start = match next(&mut events).await? {
        Some(FromApp::Message(DesktopLinkClientMessage::Start(start))) => start,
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
    let (started, web) = match start_for(start, environment, exit).await {
        Ok(started) => started,
        Err(reason) => {
            let message = shortened(&reason).into();
            link.tell(&DesktopLinkCoreMessage::Failed(
                DesktopLinkCoreMessageFailed { message },
            ));
            return Err(reason);
        }
    };
    let mut stops = StopSignals::new().map_err(|error| format!("No signals: {error}"))?;
    link.tell(&DesktopLinkCoreMessage::Ready(
        DesktopLinkCoreMessageReady { version },
    ));
    let roots = u32::try_from(started.config.roots.len()).unwrap_or(u32::MAX);
    let logger = &started.logger;
    logger.info("fdash desktop core started", [("roots", roots.into())]);
    let mut app = AppServer::new(started.api.clone(), link, Arc::clone(logger), web);
    let reason = tokio::select! {
        Some(code) = exits.recv() => return Ok(code),
        signal = stops.next() => signal.to_owned(),
        ended = serve(&mut app, &mut events) => match ended {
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
) -> Result<(StartedCore, Option<WebApp>), String> {
    let home = text(start.home_dir.clone())?;
    let installation = installation(start)?;
    let config = &installation.config_file;
    // Asked before the first configuration is there.
    let unread = unread_yaml(config);
    ensure_config(config, &home)
        .map_err(|error| format!("{} cannot be written: {error}", config.display()))?;
    let web = WebApp::load_for_start(installation.web_dir.as_deref())?;
    let environment = environment.for_desktop();
    let drives = SystemDrives::new().map_err(|error| error.message)?;
    let started = start_core(StartCoreOptions {
        environment: &environment,
        installation: &installation,
        exit,
        drives: Some(Arc::new(drives)),
    });
    let started = started.await?;
    if let Some(warning) = unread {
        started.logger.warn(&warning, []);
    }
    Ok((started, web))
}

fn installation(start: DesktopLinkClientMessageStart) -> Result<Installation, String> {
    let not_found = |error: io::Error| format!("The installation cannot be found: {error}");
    let folder = |given: WireText| path::absolute(text(given)?).map_err(not_found);
    let app_dir = folder(start.app_dir)?;
    let executable = env::current_exe().map_err(not_found)?;
    Ok(Installation {
        config_file: folder(start.state_dir)?.join("fdash.toml"),
        builtin_plugins_dir: app_dir.join("plugins"),
        plugin_host_entry: app_dir.join("apps/plugin-host/dist/main.js"),
        web_dir: Some(app_dir.join("apps/web/dist")),
        app_dir,
        node: PathBuf::from(text(start.node)?),
        worker: executable.clone(),
        executable,
        version: text(start.version)?,
    })
}

fn text(given: WireText) -> Result<String, String> {
    let refused = |text: WireText| format!("{} is not valid Unicode", text.to_string_lossy());
    given.into_string().map_err(refused)
}

/// Serves the app and answers why the core shall end.
async fn serve(app: &mut AppServer, events: &mut LinkEvents) -> Result<&'static str, String> {
    loop {
        match next(events).await? {
            Some(FromApp::Message(DesktopLinkClientMessage::Shutdown)) => {
                return Ok("the app asked");
            }
            Some(FromApp::Message(message)) => app.receive(message),
            Some(FromApp::Stream(stream)) => app.arrived(stream),
            None => return Ok("the app is gone"),
        }
    }
}

enum FromApp {
    Message(DesktopLinkClientMessage),
    Stream(Box<dyn IncomingStream>),
}

/// What the app sends next; nothing when the link has closed.
async fn next(events: &mut LinkEvents) -> Result<Option<FromApp>, String> {
    match events.recv().await {
        Some(LinkEvent::Message(message, _)) => {
            let message = DesktopLinkClientMessage::parse(message);
            // Both ends come in one package, so this is a bug.
            let message = message.map_err(|error| {
                format!("The app sent a message the core does not know: {error:?}")
            });
            message.map(|message| Some(FromApp::Message(message)))
        }
        Some(LinkEvent::Stream(stream)) => Ok(Some(FromApp::Stream(stream))),
        Some(LinkEvent::Invalid(problem)) => Err(format!("The app broke the link: {problem}")),
        Some(LinkEvent::Disconnected | LinkEvent::Exited(_)) | None => Ok(None),
    }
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
