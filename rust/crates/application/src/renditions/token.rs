//! Counterpart of `packages/application/src/renditions/rendition-token.ts`.

use fdash_domain::{UserId, VfsPath};
use fdash_json::{Json, JsonObject, from_integer, to_integer};

use super::RenditionProvider;
use crate::ports::UrlSigner;

/// How long a rendition token is valid at most (owner decision 2026-12-23; the contracts say the same).
pub const TOKEN_LIFE_MS: i64 = 24 * 60 * 60 * 1000;
/// Tokens made within one step of the clock share their expiry, so the same rendition keeps the same URL
/// (and the browser's cached copy) for that long; a token thus lives 18 to 24 hours.
pub const TOKEN_STEP_MS: i64 = 6 * 60 * 60 * 1000;
const VERSION: &str = "r2";

/// What a rendition token carries (ADR-0034): the file and its identity, the user it reads as, the
/// provider and its version and the size bucket, with its expiry (`x`). Nothing random, so the same
/// rendition gets the same URL within a step of [`TOKEN_STEP_MS`] and the browser may cache it until the
/// token expires; it changes with the file, the plugin, the step and the signing key (daily and at each
/// start).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RenditionToken {
    pub(crate) path: VfsPath,
    pub(crate) user_id: UserId,
    pub(crate) size: u64,
    pub(crate) mtime_ms: i64,
    pub(crate) provider: RenditionProvider,
    pub(crate) edge: u32,
}

/// A token made at `now`: valid until the end of its step plus 18 hours, at most 24 hours ahead.
pub(crate) fn sign_rendition_token(
    signer: &dyn UrlSigner,
    token: &RenditionToken,
    now: i64,
) -> String {
    let expires_at = now - now.rem_euclid(TOKEN_STEP_MS) + TOKEN_LIFE_MS;
    let number = |value: i64| Json::Number(from_integer(value));
    let provider = &token.provider;
    let payload: JsonObject = [
        ("v", VERSION.into()),
        ("p", token.path.to_string().into()),
        ("u", token.user_id.as_str().into()),
        ("s", number(i64::try_from(token.size).unwrap_or(i64::MAX))),
        ("m", number(token.mtime_ms)),
        ("g", provider.plugin_id.as_str().into()),
        ("n", provider.version.as_str().into()),
        ("r", provider.rendition_id.as_str().into()),
        ("e", token.edge.into()),
        ("x", number(expires_at)),
    ]
    .into_iter()
    .collect();
    signer.sign(&Json::Object(payload).to_text())
}

/// What a token this server signed carries and when it expires; `None` for any other and for one that
/// has expired at `now`.
pub(crate) fn read_rendition_token(
    signer: &dyn UrlSigner,
    token: &str,
    now: i64,
) -> Option<(RenditionToken, i64)> {
    let payload = Json::parse(&signer.verify(token)?).ok()?;
    let payload = payload.as_object()?;
    let text = |field| payload.get(field)?.as_text()?.as_str();
    let number = |field| to_integer(payload.get(field)?.as_number()?);
    let expires_at = number("x")?;
    if text("v")? != VERSION || expires_at <= now {
        return None;
    }
    let token = RenditionToken {
        path: VfsPath::parse_text(text("p")?).ok()?,
        user_id: UserId::parse(text("u")?).ok()?,
        size: number("s")?.try_into().ok()?,
        mtime_ms: number("m")?,
        provider: RenditionProvider {
            plugin_id: text("g")?.to_owned(),
            version: text("n")?.to_owned(),
            rendition_id: text("r")?.to_owned(),
        },
        edge: number("e")?.try_into().ok()?,
    };
    Some((token, expires_at))
}
