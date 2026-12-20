# ADR-0004: VfsPath model

- **Status:** Accepted (revised 2026-12-19, owner decisions A1 and A2; text form amended 2026-12-20, owner decision)
- **Date:** 2026-12-19

## Context

Every file operation names locations inside configured roots. OS paths differ per platform, can
escape a root (`..`, symlinks) and must never reach the browser (brief sections 5 and 12).

## Decision

Revised on 2026-12-19 by the owner's decisions A1 and A2 (structured paths, mounts as temporary
virtual roots). The first version (a branded `RootId` that also encoded mounts, and a wire string
`rootId:/a/b`) is replaced; see "Alternatives considered".

- **Structured path.** A location is `VfsPath { rootId, mount?, segments[] }`
  (`domain/src/vfs-path.ts`): `rootId` is always a configured root (also inside a mount, so access
  rules per root cover archives), `mount` is `MountSpec { source: VfsPath, providerId }` when the
  location is inside a file opened as a folder, and `segments` are `EntryName`s relative to the root
  or mount directory. Instances are frozen and come only from factories (`VfsPath.root`,
  `fromSegments`, `mountRoot`, `parse`, `parseText`, `inTree`). Helpers: `rootPath`, `rootKey`,
  `mountDepth`, `pathText`, `toString`; `mount.ts` keeps `mountChain` and `pathLineage`.
- **Wire and storage use the structured form** (`contracts` `VfsPathSchema`, recursive through
  `MountSchema`); a segment is a string, or `{ bytes: base64 }` for a name that is not valid UTF-8.
  Mapping lives at the boundaries (`adapters-node/src/wire/path-dto.ts`, server mappers), with a
  property test for the round trip.
- **Text form for display and URLs only**, Unix-like since 2026-12-20 (see "Amendment"):
  `/media/Movies/Alien (1979)`, the root `/media`, inside a mount
  `/media/a.zip//acme-zip.zip:/dir/file`, nested up to `MAX_MOUNT_DEPTH` = 8. `encodeSegment`
  percent-encodes `%`, `/`, `:`, control characters and escaped bytes; everything else stays literal.
  `decodeSegment` accepts only the canonical escape (an escape that spells valid UTF-8 must be
  literal), so every path has exactly one text and `parseText(toString(p))` equals `p`. HTTP query
  parameters use this form (`VfsPathTextSchema`).
- **`EntryName`** (`domain/src/entry-name.ts`): Unicode when the bytes are valid UTF-8, never
  normalised, compared exactly (case folding only by root capability, `pathKey`). Bytes that are not
  valid UTF-8 are stored reversibly as lone surrogates U+DC80 to U+DCFF (`entryNameFromBytes`,
  `entryNameToBytes`, strict UTF-8 decoding: no overlong forms, no encoded surrogates). Rejected: empty,
  `.`, `..`, NUL and other lone surrogates. `/`, `\` and `:` are allowed in the domain; providers
  reject names their platform cannot store with `INVALID_NAME`. `displayName` shows escaped bytes as
  `\xNN`. This replaces "unsupported entries" (decision C-3): such files are now ordinary entries.
- **`RootKey`** (branded string): the configured root id, or a canonical text for a mount
  (`/media/a.zip//acme-zip.zip`). Map key for providers, capabilities and mount lifetimes; never parsed.
  `parseRootId` accepts configured ids only.
- Only `adapters-node` maps a `VfsPath` to an OS path, and checks containment against the real path
  of the root there. The domain and the wire format never contain OS paths.
- Relations (`parent`, `child`, `contains`, `isAncestorOf`, `relativeSegments`) are domain functions
  with property tests.

### Mounted roots (owner decisions, 2026-12-19)

- A mount is identified by its source file and its provider (`<pluginId>.<providerId>`), so a tab or
  an interrupted job holding a path inside it recreates the mount after a restart, with no registry.
- `Root` is `{ path, label, capabilities }`, where `path` is the root directory (configured or mount).
- Lifetime is an application state model keyed by `RootKey` (holders: clients through `mounts.inUse`,
  jobs, nested mounts, and an "opening" holder while a nested mount opens); idle mounts close after a
  grace period.
- Plan validation treats a path in a mount as depending on its source lineage (`pathLineage`):
  removing the archive or an ancestor, writing the archive earlier in the same plan, or copying,
  moving or writing a file output into the archive being read is rejected.

## Alternatives considered

- Plain strings with a normalising helper: every caller would have to remember to normalise; a branded
  value object makes invalid paths unrepresentable.
- OS paths in the core with a "jail" check at the edge: leaks platform details into the domain and the
  UI, and makes SFTP or other providers awkward.
- Mounts with opaque, generated ids (`~m1`) registered by an API call: tabs, jobs and plans would need
  a separate mount descriptor to survive a restart, and every client would have to re-register and
  rewrite paths. Rejected in favour of derived ids.
- A mount encoded inside a branded string `RootId` (`<source>//<providerId>`, the first version of
  this ADR): every root-keyed lookup kept working, but text parsing was needed everywhere, names with
  `:` or `/` needed special rules, and per-root access rules could not see the configured root.
  Replaced by the structured path (owner decision A1).
- Text paths on the wire with escaping: one string per path is compact, but every boundary would have
  to parse and escape, and invalid UTF-8 names would need a second channel. Kept only for display and
  URLs.
- Unicode normalisation (NFC) of names: two different files could map to one name. Rejected.
- Dropping or hiding names that are not valid UTF-8: such files could not be copied or deleted.
- `!` as separator (`a.zip!/dir`, Total Commander style): `!` is a valid file name character, so it
  would be ambiguous.

## Local containment (M1)

`LocalVfsProvider` builds OS paths as bytes from the root's real path and the names' original
bytes, resolves the real path on every call and refuses anything outside the root's real path.
Node has no `openat` or per-component `O_NOFOLLOW`, so a symlink swapped in between the check and
the use cannot be excluded entirely. The residual race is narrowed: listings and lookups resolve
their folder again afterwards, reads open the file non-blocking, verify that the path still leads to
the opened inode, and reopen and verify again when the body is read. Hard links cannot be told
apart from ordinary files: a hard link inside a root to a file elsewhere on the same filesystem is
served like any file of the root. That is the same trust as the root's own contents (whoever can
create the link could copy the file), and it is documented for administrators. Errors behind a link
that leaves the root are `OUTSIDE_ROOT`, whatever exists out there.

## Consequences

- An SFTP or cloud `VfsProvider` gets the same path model without domain changes.
- Case-insensitive roots are a capability of the root; conflict detection uses it (M1 to M3).
- `pathKey` of a path in a mount folds the whole text, source part included, when the mount is
  case-insensitive; this errs towards reporting a conflict. Two spellings of the same archive on a
  case-insensitive root give two root keys (both read-only, so harmless; noted for writable mounts).
- A path inside a mount can be long (each nesting level carries its source path).
- Names with invalid UTF-8 survive every layer: wire `{ bytes }`, domain surrogate escape, original
  bytes on disk.
- Scenario "a name with invalid UTF-8 and a colon": listed, shown as `\xNN`, written in the canonical
  text form as `%NN` and `%3A`, copied and renamed with the original bytes.
- URLs carry the text form in two layers: the canonical text form (`%NN` for escaped bytes and
  special characters, other Unicode as is), then `encodeURIComponent` of that text
  (`encodeQuery`), so `a\xFF:b` travels as `a%25FF%253Ab`. The server decodes the query strictly
  (invalid UTF-8 escapes, repeated keys and non-canonical text are refused; `+` is a plus), so a
  wrongly encoded path is an error, never a different file (review G42).

## Amendment 2026-12-20: Unix-like text form (owner decision)

The text form starts with `/` and the root id is its first segment: `/` is the roots overview (not
a path; the path bar shows it), `/media` a root, `/media/Deep/level 1` a folder,
`/media/a.zip//acme-zip.zip:/dir` a path in a mount. Before, it was `rootId:/path` (`media:/`,
`media:/Deep/level 1`, `media:/a.zip//acme-zip.zip:/dir`).

- Unambiguous: root ids match `^[a-z0-9][a-z0-9_-]{0,31}$` (`parseRootId`, the same pattern in the
  `fdash.yaml` schema), so they never contain `/`, `%` or `:` and need no escaping. A root has no
  trailing `/` (`/media/` is refused), so each path still has exactly one text.
- Unchanged: the escaping of names (`encodeSegment`, `decodeSegment`), the mount syntax
  `<source>//<providerId>:/<path>` (only the prefix of the innermost source changed), the
  structured form on the wire and in storage.
- Implemented in `VfsPath.toString` and `parseText` (domain) and `formatPathText` (contracts),
  held together by the property test in `adapters-node/src/wire/path-dto.test.ts`.
- Stored data: only `job_steps.source` and `job_steps.target` in SQLite held the text form; schema
  migration 2 rewrites them (`adapters-node/src/persistence/sqlite/migrations.ts`, tested with a
  version 1 database). Job labels written before keep the old spelling (display text, never parsed).
- The old form is not accepted anywhere (the app is unreleased): `?path=media:/x` is refused with
  `VALIDATION_ERROR`, and the path bar does not convert it.
