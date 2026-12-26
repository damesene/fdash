//! Makes a rendition through a plugin and keeps it, or its failure, in the cache.

use std::collections::HashMap;
use std::fmt;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use bytes::{Bytes, BytesMut};
use fdash_domain::{
    DomainError, DomainErrorCode, EntryName, RenditionFormat, UserIdentity, VfsPath,
};
use fdash_json::{Json, from_integer};
use futures_util::future::{BoxFuture, Shared};
use futures_util::{FutureExt as _, StreamExt as _};
use tokio::sync::oneshot;

use super::fatal_files::{FatalFiles, WatchedSource};
use crate::mounts::{MountHandle, SourceFile};
use crate::ports::{CancelSignal, PluginRendition, Render, RenditionInfo, VfsProvider};
use crate::use_cases::UseCaseDeps;

/// The most bytes a rendition may have (a 2048 px PNG with alpha stays far below).
const MAX_RENDITION_BYTES: usize = 32 * 1024 * 1024;

/// What renditions are asked in: WebP first (it keeps alpha), the others as fallbacks.
const OUTPUT_FORMATS: [RenditionFormat; 3] = [
    RenditionFormat::Webp,
    RenditionFormat::Jpeg,
    RenditionFormat::Png,
];

/// Plugin errors that mean "this file cannot be rendered", remembered as failures (ADR-0034).
const EXPECTED_FAILURES: [&str; 3] = ["unsupported", "invalidInput", "notFound"];

/// The numbers of rendition sources start here, above those of mounts.
const FIRST_SOURCE: u32 = 1 << 31;

/// Who makes a rendition: a plugin's rendition role.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenditionProvider {
    pub plugin_id: String,
    pub version: String,
    /// The id of the rendition in the plugin's manifest.
    pub rendition_id: String,
}

/// A file as a rendition is made of it: its identity is part of the cache key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenditionSource {
    pub path: VfsPath,
    pub name: EntryName,
    pub size: u64,
    pub mtime_ms: i64,
}

/// One rendition to make: the file, its provider and the size bucket.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RenditionRequest {
    pub source: RenditionSource,
    pub provider: RenditionProvider,
    pub edge: u32,
}

impl RenditionRequest {
    /// The same rendition in another size.
    pub(crate) fn with_edge(&self, edge: u32) -> Self {
        Self {
            edge,
            ..self.clone()
        }
    }
}

/// The cache key of a rendition (ADR-0034): file identity, plugin and version, size, format. The Node
/// core writes the same text.
pub(crate) fn rendition_key(request: &RenditionRequest) -> String {
    let RenditionRequest {
        source,
        provider,
        edge,
    } = request;
    let formats = OUTPUT_FORMATS.map(RenditionFormat::as_str).join("|");
    let size = i64::try_from(source.size).unwrap_or(i64::MAX);
    let key = vec![
        source.path.to_string().into(),
        Json::Number(from_integer(size)),
        Json::Number(from_integer(source.mtime_ms)),
        provider.plugin_id.as_str().into(),
        provider.version.as_str().into(),
        provider.rendition_id.as_str().into(),
        (*edge).into(),
        formats.into(),
    ];
    Json::List(key).to_text()
}

type Rendered = Result<(RenditionInfo, Bytes), DomainError>;

/// Makes renditions with their plugins (ADR-0034): one render at a time per plugin (a WebAssembly codec
/// holds a whole image in memory), requests for the same key share one render, a render nobody wants any
/// more is dropped before its turn, results and expected failures are cached, and the plugin's host is
/// restarted after any failed render so a wedged or bloated codec never serves the next one. A file whose
/// render crashed the plugin or ran out of time is not tried again until the core restarts. A render
/// that has begun runs to its end in a task of its own, also when who asked went away. Copies share
/// their renders.
#[derive(Clone)]
pub struct RenditionRenderer(Arc<Renderer>);

struct Renderer {
    deps: Arc<UseCaseDeps>,
    /// Renders that wait for their turn or run, by cache key.
    pending: Mutex<HashMap<String, Pending>>,
    /// Held by the render in progress, by plugin; the others wait in the order they came.
    turns: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    sources: AtomicU32,
    fatal: FatalFiles,
}

struct Pending {
    /// For each who asked, what tells that they went away; `None` for one who waits in any case.
    askers: Vec<Option<CancelSignal>>,
    rendered: Shared<BoxFuture<'static, Rendered>>,
}

impl RenditionRenderer {
    pub(crate) fn new(deps: &Arc<UseCaseDeps>) -> Self {
        Self(Arc::new(Renderer {
            deps: Arc::clone(deps),
            pending: Mutex::default(),
            turns: Mutex::default(),
            sources: AtomicU32::new(FIRST_SOURCE),
            fatal: FatalFiles::new(),
        }))
    }

    /// Whether a render of this file ended the plugin's process since the core started: then it is not
    /// tried again, in any size.
    pub(crate) fn is_fatal(&self, request: &RenditionRequest) -> bool {
        self.0.fatal.contains(request)
    }

    /// The rendition's bytes, made now. `gone` is asked when its turn comes: when everyone who asked for
    /// this rendition is gone, it is dropped with `CANCELLED` (the image left the screen).
    pub async fn render(
        &self,
        identity: &UserIdentity,
        request: RenditionRequest,
        source: Arc<dyn VfsProvider>,
        gone: Option<CancelSignal>,
    ) -> Result<(RenditionInfo, Bytes), DomainError> {
        let key = rendition_key(&request);
        let rendered = {
            let mut pending = lock(&self.0.pending);
            // One that has ended but is still here panicked: it is made again.
            let running = pending.get_mut(&key);
            let running = running.filter(|render| render.rendered.peek().is_none());
            if let Some(running) = running {
                running.askers.push(gone);
                running.rendered.clone()
            } else {
                let (done, rendered) = oneshot::channel();
                let rendered = rendered.map(|rendered| rendered.unwrap_or_else(|_| Err(dropped())));
                let rendered = rendered.boxed().shared();
                let askers = vec![gone];
                let render = Pending {
                    askers,
                    rendered: rendered.clone(),
                };
                pending.insert(key.clone(), render);
                let shared = Arc::clone(&self.0);
                let identity = identity.clone();
                let task = async move {
                    let made = shared.in_turn(&identity, &request, source, &key).await;
                    // Nobody may wait for it any more.
                    drop(done.send(made));
                };
                self.0.deps.tasks.spawn(task.boxed());
                rendered
            }
        };
        rendered.await
    }
}

impl fmt::Debug for RenditionRenderer {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("RenditionRenderer")
            .finish_non_exhaustive()
    }
}

impl Renderer {
    async fn in_turn(
        &self,
        identity: &UserIdentity,
        request: &RenditionRequest,
        source: Arc<dyn VfsProvider>,
        key: &str,
    ) -> Rendered {
        let turn = {
            let mut turns = lock(&self.turns);
            let turn = turns.entry(request.provider.plugin_id.clone());
            Arc::clone(turn.or_default())
        };
        let _turn = turn.lock().await;
        if !self.is_wanted(key) {
            return Err(dropped());
        }
        let made = self.make(identity, request, source, key).await;
        lock(&self.pending).remove(key);
        made
    }

    /// Whether anyone still waits for the rendition; forgets one that nobody does, so whoever asks next
    /// starts it again.
    fn is_wanted(&self, key: &str) -> bool {
        let mut pending = lock(&self.pending);
        let is_wanted = pending.get(key).is_some_and(|render| {
            let mut askers = render.askers.iter();
            askers.any(|gone| !gone.as_ref().is_some_and(CancelSignal::is_cancelled))
        });
        if !is_wanted {
            pending.remove(key);
        }
        is_wanted
    }

    async fn make(
        &self,
        identity: &UserIdentity,
        request: &RenditionRequest,
        provider: Arc<dyn VfsProvider>,
        key: &str,
    ) -> Rendered {
        let RenditionSource {
            path, name, size, ..
        } = &request.source;
        let most = self.deps.limits.renditions.max_input_bytes;
        if *size > most {
            let message = format!("The file is larger than {most} bytes");
            return self.cannot(key, "tooLarge", message).await;
        }
        if self.fatal.contains(request) {
            let message = "The plugin stopped working on this file";
            return Err(unsupported(message.to_owned(), "crashed"));
        }
        let plugin_id = request.provider.plugin_id.as_str();
        // The upper half of the numbers, over and over.
        let id = self.sources.fetch_add(1, Ordering::Relaxed) | FIRST_SOURCE;
        let source = SourceFile {
            provider,
            path: path.clone(),
            size: *size,
        };
        let source = Arc::new(WatchedSource::new(Arc::new(source)));
        let render = Render {
            rendition_id: request.provider.rendition_id.clone(),
            source: MountHandle {
                id: id.into(),
                source: Arc::clone(&source) as _,
            },
            source_name: name.clone(),
            source_size: *size,
            max_edge: request.edge,
            formats: OUTPUT_FORMATS.into(),
        };
        let hosts = &self.deps.plugin_hosts;
        let rendition = match hosts.call(plugin_id, render, &identity.into()).await {
            Ok(rendition) => read_all(rendition).await,
            Err(error) => Err(error),
        };
        let (info, bytes) = match rendition {
            Ok(rendition) => rendition,
            Err(error) => return self.failed(key, request, &source, error).await,
        };
        let cache = &self.deps.rendition_cache;
        if let Err(error) = cache.store(key, &info, bytes.clone()).await {
            let reason = ("reason", error.message.into());
            let fields = [("pluginId", plugin_id.into()), reason];
            let logger = &self.deps.logger;
            logger.warn("A rendition could not be cached", fields);
        }
        Ok((info, bytes))
    }

    async fn failed(
        &self,
        key: &str,
        request: &RenditionRequest,
        source: &WatchedSource,
        error: DomainError,
    ) -> Rendered {
        let plugin_id = request.provider.plugin_id.as_str();
        let details = error.details.as_ref();
        let reason = details.and_then(|details| details.get("reason")?.as_text()?.as_str());
        let reason = reason.unwrap_or(error.code.as_str()).to_owned();
        // A timeout already stopped the host; any other failure restarts it before the next render.
        if reason != "timeout" {
            self.deps.plugin_hosts.recycle(plugin_id).await;
        }
        if EXPECTED_FAILURES.contains(&reason.as_str()) {
            return self.cannot(key, &reason, error.message).await;
        }
        self.fatal.failed(request, &reason, source);
        let fields = [("pluginId", plugin_id.into()), ("reason", reason.into())];
        self.deps.logger.warn("A rendition failed", fields);
        Err(error)
    }

    /// Remembers that there is no rendition of this file.
    async fn cannot(&self, key: &str, reason: &str, message: String) -> Rendered {
        self.deps.rendition_cache.store_failure(key, reason).await;
        Err(unsupported(message, reason))
    }
}

fn unsupported(message: String, reason: &str) -> DomainError {
    DomainError::new(DomainErrorCode::Unsupported, message)
        .with_details([("reason", reason.into())])
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn dropped() -> DomainError {
    let message = "The rendition is no longer needed";
    DomainError::new(DomainErrorCode::Cancelled, message)
}

/// The plugin's rendition with its bytes, at most [`MAX_RENDITION_BYTES`].
async fn read_all(rendition: PluginRendition) -> Rendered {
    let mut stream = rendition.bytes.0;
    let mut bytes = BytesMut::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        if bytes.len().saturating_add(chunk.len()) > MAX_RENDITION_BYTES {
            let message = "The rendition is too large";
            return Err(DomainError::new(DomainErrorCode::PluginError, message)
                .with_details([("reason", "invalidInput".into())]));
        }
        bytes.extend_from_slice(&chunk);
    }
    let info = RenditionInfo {
        format: rendition.format,
        size: rendition.size,
        source_size: rendition.source_size,
        placeholder: rendition.placeholder,
    };
    Ok((info, bytes.freeze()))
}
