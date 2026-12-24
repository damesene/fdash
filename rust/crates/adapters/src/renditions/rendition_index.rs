//! Counterpart of the index in `packages/adapters-node/src/renditions/fs-rendition-cache.ts`: the table
//! of `index.db`. Its functions run on the thread of the database.

use fdash_application::ports::{CachedRendition, Placeholder, RenditionInfo};
use fdash_domain::{PixelSize, RenditionFormat};
use fdash_json::WireText;
use rusqlite::{Connection, OptionalExtension as _, Row, Transaction, params};

/// Version of the table; another version is discarded (it is a cache). 2: the source image's size
/// (`source_width`, `source_height`).
const INDEX_VERSION: i64 = 2;

/// Remembered failures kept at most; the oldest go first.
const MAX_FAILURES: i64 = 100_000;

/// An entry as stored, without its key.
pub(super) struct IndexRow {
    pub(super) entry: CachedRendition,
    pub(super) used_at: i64,
}

/// A rendition that was removed from the index: its file is of no use any more.
pub(super) struct Evicted {
    pub(super) key: String,
    pub(super) format: RenditionFormat,
}

/// Creates the table, unless it is there in this version.
pub(super) fn prepare_index(connection: &Connection) -> rusqlite::Result<()> {
    let version: i64 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version == INDEX_VERSION {
        return Ok(());
    }
    connection.execute_batch(
        "DROP TABLE IF EXISTS renditions;
         CREATE TABLE renditions (
           key TEXT PRIMARY KEY,
           kind TEXT NOT NULL,
           format TEXT,
           width INTEGER,
           height INTEGER,
           source_width INTEGER,
           source_height INTEGER,
           placeholder_format TEXT,
           placeholder_value TEXT,
           bytes INTEGER NOT NULL,
           reason TEXT,
           used_at INTEGER NOT NULL
         ) WITHOUT ROWID;
         CREATE INDEX renditions_used ON renditions (kind, used_at);",
    )?;
    connection.pragma_update(None, "user_version", INDEX_VERSION)
}

pub(super) fn total_bytes(connection: &Connection) -> rusqlite::Result<u64> {
    let sum = "SELECT COALESCE(SUM(bytes), 0) FROM renditions";
    connection.query_row(sum, [], |row| Ok(natural(row.get(0)?)))
}

/// The entry of a key; `None` too for one this build cannot read.
pub(super) fn find(connection: &Connection, key: &str) -> rusqlite::Result<Option<IndexRow>> {
    let mut select = connection.prepare_cached("SELECT * FROM renditions WHERE key = ?1")?;
    let row = select.query_row([key], |row| {
        let entry = entry_from_row(row)?;
        let used_at = row.get("used_at")?;
        Ok(entry.map(|entry| IndexRow { entry, used_at }))
    });
    Ok(row.optional()?.flatten())
}

fn entry_from_row(row: &Row<'_>) -> rusqlite::Result<Option<CachedRendition>> {
    let kind: String = row.get("kind")?;
    if kind == "failed" {
        let reason: Option<String> = row.get("reason")?;
        let reason = reason.unwrap_or_else(|| "failed".to_owned());
        return Ok(Some(CachedRendition::Failed { reason }));
    }
    let Some(format) = format_of(row)? else {
        return Ok(None);
    };
    let edge = |column| row.get::<_, Option<u32>>(column);
    let text = |column| row.get::<_, Option<String>>(column);
    let source = edge("source_width")?.zip(edge("source_height")?);
    let placeholder = text("placeholder_format")?.zip(text("placeholder_value")?);
    let info = RenditionInfo {
        format,
        size: PixelSize {
            width: edge("width")?.unwrap_or(0),
            height: edge("height")?.unwrap_or(0),
        },
        source_size: source.map(|(width, height)| PixelSize { width, height }),
        placeholder: placeholder.map(|(format, value)| Placeholder {
            format: WireText::from(format),
            value: WireText::from(value),
        }),
    };
    let bytes = natural(row.get("bytes")?);
    Ok(Some(CachedRendition::Ready { info, bytes }))
}

fn format_of(row: &Row<'_>) -> rusqlite::Result<Option<RenditionFormat>> {
    let format: Option<String> = row.get("format")?;
    Ok(format.and_then(|format| RenditionFormat::from_text(&format)))
}

pub(super) fn mark_used(connection: &Connection, key: &str, now: i64) -> rusqlite::Result<()> {
    let update = "UPDATE renditions SET used_at = ?1 WHERE key = ?2";
    connection.execute(update, params![now, key]).map(drop)
}

/// Removes the entry of a key.
pub(super) fn forget(connection: &Connection, key: &str) -> rusqlite::Result<()> {
    let delete = "DELETE FROM renditions WHERE key = ?1";
    connection.execute(delete, [key]).map(drop)
}

/// Adds or replaces a rendition of `bytes`, then removes the ones used longest ago until all fit
/// `max_bytes`. `total` is what the cache holds, before and after.
pub(super) fn insert_ready(
    transaction: &Transaction<'_>,
    key: &str,
    entry: (&RenditionInfo, u64),
    now: i64,
    (total, max_bytes): (&mut u64, u64),
) -> rusqlite::Result<Vec<Evicted>> {
    let (info, bytes) = entry;
    let old = "SELECT bytes FROM renditions WHERE key = ?1";
    let old = transaction.query_row(old, [key], |row| Ok(natural(row.get(0)?)));
    let old = old.optional()?.unwrap_or(0);
    let text = |text: &WireText| text.to_string_lossy().into_owned();
    let placeholder = info.placeholder.as_ref();
    let mut insert = transaction.prepare_cached(
        "INSERT OR REPLACE INTO renditions
           (key, kind, format, width, height, source_width, source_height, placeholder_format,
            placeholder_value, bytes, reason, used_at)
         VALUES (?1, 'ready', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL, ?10)",
    )?;
    insert.execute(params![
        key,
        info.format.as_str(),
        info.size.width,
        info.size.height,
        info.source_size.map(|size| size.width),
        info.source_size.map(|size| size.height),
        placeholder.map(|placeholder| text(&placeholder.format)),
        placeholder.map(|placeholder| text(&placeholder.value)),
        i64::try_from(bytes).unwrap_or(i64::MAX),
        now,
    ])?;
    *total = total.saturating_sub(old).saturating_add(bytes);
    if *total > max_bytes {
        return evict(transaction, total, max_bytes);
    }
    Ok(Vec::new())
}

fn evict(
    transaction: &Transaction<'_>,
    total: &mut u64,
    max_bytes: u64,
) -> rusqlite::Result<Vec<Evicted>> {
    let mut evicted = Vec::new();
    {
        let mut oldest = transaction.prepare_cached(
            "SELECT key, format, bytes FROM renditions WHERE kind = 'ready' ORDER BY used_at, key",
        )?;
        let mut rows = oldest.query([])?;
        while *total > max_bytes {
            let Some(row) = rows.next()? else { break };
            *total = total.saturating_sub(natural(row.get("bytes")?));
            evicted.push(Evicted {
                key: row.get("key")?,
                format: format_of(row)?.unwrap_or(RenditionFormat::Webp),
            });
        }
    }
    for Evicted { key, .. } in &evicted {
        forget(transaction, key)?;
    }
    Ok(evicted)
}

/// Remembers a failure in place of what the key had.
pub(super) fn insert_failure(
    transaction: &Transaction<'_>,
    key: &str,
    reason: &str,
    now: i64,
) -> rusqlite::Result<()> {
    transaction.execute(
        "INSERT OR REPLACE INTO renditions (key, kind, bytes, reason, used_at)
         VALUES (?1, 'failed', 0, ?2, ?3)",
        params![key, reason, now],
    )?;
    let count = "SELECT COUNT(*) FROM renditions WHERE kind = 'failed'";
    let count: i64 = transaction.query_row(count, [], |row| row.get(0))?;
    if count > MAX_FAILURES {
        transaction.execute(
            "DELETE FROM renditions WHERE key IN
               (SELECT key FROM renditions WHERE kind = 'failed' ORDER BY used_at LIMIT ?1)",
            [count.saturating_sub(MAX_FAILURES)],
        )?;
    }
    Ok(())
}

fn natural(number: i64) -> u64 {
    u64::try_from(number).unwrap_or(0)
}
