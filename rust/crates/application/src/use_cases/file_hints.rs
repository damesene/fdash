//! Hints for the files a list shows: their type by content and their renditions (ADR-0034).

use std::sync::Arc;

use fdash_domain::{
    CONTENT_PROBE_BYTES, ContentCandidate, DomainError, DomainErrorCode, Entry, EntryKind,
    EntryName, RENDITION_BUCKETS, UserIdentity, VfsPath, probe_content, rendition_bucket_for,
};
use futures_util::StreamExt as _;

use super::UseCaseDeps;
use super::file_hint_types::{
    FileHint, FileHintError, FileHintRequest, ProbedType, RenditionFacts, RenditionHint,
    RenditionLink,
};
use crate::bounded_cache::BoundedCache;
use crate::ports::{CachedRendition, ReadOptions, VfsProvider};
use crate::renditions::{
    FileRoles, RenditionProvider, RenditionRenderer, RenditionRequest, RenditionSource,
    RenditionToken, cached_facts, facts_of, rendition_key, sign_rendition_token,
};

/// Probe answers kept.
const PROBE_CACHE_SIZE: usize = 20_000;

/// The most items one request asks about (the contract's `MAX_FILE_HINTS`; a test of core-api keeps
/// them equal).
pub const MAX_FILE_HINTS: usize = 200;

/// Hints for the rows a list shows (ADR-0034): the content probe for files whose extension is missing or
/// ambiguous (at most the first 8 KiB, rules of the enabled plugins' file types, evaluated by the core;
/// answers cached by file identity and plugin set), and per file the rendition's state at the size bucket
/// for `edge`, its token and its cached placeholder. Plugin code runs only for the one item that asks
/// `facts`: its smallest rendition is made when no placeholder is cached. Every other rendition is made
/// when its token is read. Each path is read-checked; a path the caller may not read fails the request, a
/// file that is gone only its item.
#[derive(Debug)]
pub struct GetFileHints {
    deps: Arc<UseCaseDeps>,
    renditions: Arc<RenditionRenderer>,
    /// The type of a file whose content was looked at, `None` when no rule matched.
    probes: BoundedCache<ProbeKey, Option<String>>,
}

/// One revision of a file, the plugins whose rules looked at it and how.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct ProbeKey {
    path: VfsPath,
    size: Option<u64>,
    mtime_ms: i64,
    plugins: Arc<str>,
    any_type: bool,
}

/// A file an item names.
struct File {
    provider: Arc<dyn VfsProvider>,
    name: EntryName,
    entry: Entry,
}

/// A rendition to look up in the cache once all items are known.
struct Offer {
    /// The hint it belongs to.
    index: usize,
    token: String,
    /// The file's cache keys by bucket, the asked bucket first.
    keys: Vec<(u32, String)>,
    /// The file ended the plugin's process before: only what is cached is offered.
    is_fatal: bool,
    /// Asked with `facts`: the smallest rendition, made when no placeholder is cached.
    smallest: Option<(RenditionRequest, Arc<dyn VfsProvider>)>,
}

impl GetFileHints {
    pub(super) fn new(deps: &Arc<UseCaseDeps>, renditions: &Arc<RenditionRenderer>) -> Self {
        Self {
            deps: Arc::clone(deps),
            renditions: Arc::clone(renditions),
            probes: BoundedCache::new(PROBE_CACHE_SIZE),
        }
    }

    pub async fn execute(
        &self,
        identity: &UserIdentity,
        items: &[FileHintRequest],
        edge: f64,
    ) -> Result<Vec<FileHint>, DomainError> {
        if items.len() > MAX_FILE_HINTS {
            let message = format!("At most {MAX_FILE_HINTS} items at once");
            return Err(DomainError::new(DomainErrorCode::ValidationError, message));
        }
        if items.iter().filter(|item| item.facts).count() > 1 {
            let message = "At most one item may ask for facts";
            return Err(DomainError::new(DomainErrorCode::ValidationError, message));
        }
        let plugins = self.deps.plugins.list().await?;
        let roles = FileRoles::new(&plugins);
        let fingerprint: Arc<str> = roles.fingerprint().into();
        let bucket = rendition_bucket_for(edge);
        let mut hints = Vec::with_capacity(items.len());
        let mut offers = Vec::new();
        for item in items {
            let mut hint = FileHint::default();
            match self.file(identity, &item.path).await? {
                Err(error) => hint.error = Some(error),
                Ok(file) => {
                    let mut probed = None;
                    if item.probe {
                        probed = self.probe(&file, &roles, &fingerprint, item.any_type).await;
                        let known = probed.clone().map(ProbedType::Known);
                        hint.content_type = Some(known.unwrap_or(ProbedType::Unknown));
                    }
                    if item.rendition {
                        let provider = roles.provider_for(&file.name, probed.as_deref());
                        hint.rendition = Some(RenditionHint::None);
                        offers.extend(provider.map(|provider| {
                            let request = file.rendition(provider, bucket);
                            let offer = self.offer(identity, hints.len(), &request);
                            offer.with_facts(item.facts, &request, file.provider)
                        }));
                    }
                }
            }
            hints.push(hint);
        }
        let keys = offers.iter().flat_map(|offer| &offer.keys);
        let keys: Vec<_> = keys.map(|(_, key)| key.clone()).collect();
        let cached = self.deps.rendition_cache.lookup(&keys).await;
        for offer in offers {
            let index = offer.index;
            let known = |(edge, key): &(u32, String)| Some((*edge, cached.get(key)?));
            let asked = offer.keys.first().and_then(|(_, key)| cached.get(key));
            let facts = cached_facts(offer.keys.iter().filter_map(known));
            let is_failed = match asked {
                Some(CachedRendition::Failed { .. }) => true,
                Some(CachedRendition::Ready { .. }) => false,
                None => offer.is_fatal,
            };
            let rendition = if is_failed {
                RenditionHint::Failed { edge: bucket }
            } else {
                let link = RenditionLink {
                    token: offer.token,
                    edge: bucket,
                    facts: self.with_made(identity, facts, offer.smallest).await,
                };
                match asked {
                    Some(_) => RenditionHint::Ready(link),
                    None => RenditionHint::Available(link),
                }
            };
            if let Some(hint) = hints.get_mut(index) {
                hint.rendition = Some(rendition);
            }
        }
        Ok(hints)
    }

    /// The file at `path`, or why the item has no hint. Fails when the caller may not read it.
    async fn file(
        &self,
        identity: &UserIdentity,
        path: &VfsPath,
    ) -> Result<Result<File, FileHintError>, DomainError> {
        let provider = match self.deps.readable_provider(identity, path).await {
            Ok(provider) => provider,
            Err(error) if error.code == DomainErrorCode::PermissionDenied => return Err(error),
            Err(error) => return Ok(Err(FileHintError::Unreadable(error.code))),
        };
        let entry = match provider.stat(path).await {
            Ok(entry) => entry,
            Err(error) => return Ok(Err(FileHintError::Unreadable(error.code))),
        };
        let name = path.name().filter(|_| entry.kind == EntryKind::File);
        let file = name.cloned().map(|name| File {
            provider,
            name,
            entry,
        });
        Ok(file.ok_or(FileHintError::NotAFile))
    }

    /// Offers the rendition `request` with a token.
    fn offer(&self, identity: &UserIdentity, index: usize, request: &RenditionRequest) -> Offer {
        let source = &request.source;
        let token = RenditionToken {
            path: source.path.clone(),
            user_id: identity.id.clone(),
            size: source.size,
            mtime_ms: source.mtime_ms,
            provider: request.provider.clone(),
            edge: request.edge,
        };
        let deps = &self.deps;
        let others = RENDITION_BUCKETS.into_iter();
        let others = others.filter(|edge| *edge != request.edge);
        let edges = std::iter::once(request.edge).chain(others);
        Offer {
            index,
            token: sign_rendition_token(&*deps.url_signer, &token, deps.clock.now()),
            keys: edges
                .map(|edge| (edge, rendition_key(&request.with_edge(edge))))
                .collect(),
            is_fatal: self.renditions.is_fatal(request),
            smallest: None,
        }
    }

    /// What is known of the file, with the placeholder and pixel size of its smallest rendition, made now
    /// (shared with a read of the same rendition in flight), when no placeholder is known. Only what was
    /// known before when it cannot be made.
    async fn with_made(
        &self,
        identity: &UserIdentity,
        known: RenditionFacts,
        smallest: Option<(RenditionRequest, Arc<dyn VfsProvider>)>,
    ) -> RenditionFacts {
        let Some((request, provider)) = smallest.filter(|_| known.placeholder.is_none()) else {
            return known;
        };
        let edge = request.edge;
        let renditions = &self.renditions;
        match renditions.render(identity, request, provider, None).await {
            Ok((info, _)) => known.or(facts_of(edge, &info)),
            Err(_) => known,
        }
    }

    /// The file type whose content rule matches the file's first bytes, `None` for none. Cached per file
    /// revision, plugin set and kind of look.
    async fn probe(
        &self,
        file: &File,
        roles: &FileRoles<'_>,
        plugins: &Arc<str>,
        any_type: bool,
    ) -> Option<String> {
        let key = ProbeKey {
            path: file.entry.path.clone(),
            size: file.entry.size,
            mtime_ms: file.entry.mtime_ms,
            plugins: Arc::clone(plugins),
            any_type,
        };
        if let Some(known) = self.probes.get(&key) {
            return known;
        }
        let first = roles.content_candidates(&file.name);
        let second = if any_type {
            roles.wrong_extension_candidates(&file.name)
        } else {
            Vec::new()
        };
        let found = if first.is_empty() && second.is_empty() {
            None
        } else {
            file.head().await.and_then(|head| {
                let matching = |types: &[ContentCandidate<&str>]| {
                    probe_content(&head, types).map(|id| (*id).to_owned())
                };
                matching(&first).or_else(|| matching(&second))
            })
        };
        self.probes.insert(key, found.clone());
        found
    }
}

impl Offer {
    fn with_facts(
        mut self,
        facts: bool,
        request: &RenditionRequest,
        provider: Arc<dyn VfsProvider>,
    ) -> Self {
        let [smallest, ..] = RENDITION_BUCKETS;
        self.smallest = facts.then(|| (request.with_edge(smallest), provider));
        self
    }
}

impl File {
    fn rendition(&self, provider: RenditionProvider, edge: u32) -> RenditionRequest {
        RenditionRequest {
            source: RenditionSource {
                path: self.entry.path.clone(),
                name: self.name.clone(),
                size: self.entry.size.unwrap_or(0),
                mtime_ms: self.entry.mtime_ms,
            },
            provider,
            edge,
        }
    }

    /// The first [`CONTENT_PROBE_BYTES`] of the file; `None` when it cannot be read. The range ends at the
    /// file's size: providers fail a range past the end (a file that shrank while read).
    async fn head(&self) -> Option<Vec<u8>> {
        let most = u64::try_from(CONTENT_PROBE_BYTES).unwrap_or(u64::MAX);
        let end = self.entry.size.map_or(most, |size| size.min(most));
        let options = ReadOptions {
            now: true,
            ..ReadOptions::between(0, end)
        };
        let opened = self.provider.read(&self.entry.path, options).await;
        let mut stream = opened.ok()?.data;
        let mut head = Vec::new();
        while head.len() < CONTENT_PROBE_BYTES
            && let Some(chunk) = stream.next().await
        {
            head.extend_from_slice(&chunk.ok()?);
        }
        head.truncate(CONTENT_PROBE_BYTES);
        Some(head)
    }
}
