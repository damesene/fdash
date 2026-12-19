# ADR-0004: VfsPath model

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

Every file operation names locations inside configured roots. OS paths differ per platform, can
escape a root (`..`, symlinks) and must never reach the browser (brief sections 5 and 12).

## Decision

- A location is a `VfsPath`: a `RootId` plus a list of validated `EntryName` segments. The class has a
  private constructor; instances come only from `VfsPath.root`, `fromSegments`, `parse` (text starting
  with "/") or `parseWire` (`<rootId>:/<path>`, split at the first colon, or for mounted roots as
  below), and are frozen.
- `EntryName` rejects empty names, `.`, `..`, `/`, NUL and strings that are not well-formed UTF-16.
  Names are compared byte for byte: no Unicode normalization; names the platform cannot represent are
  reported as unsupported entries (decisions-log, Q2 A).
- Only `adapters-node` maps a `VfsPath` to an OS path, and checks containment against the real path
  of the root there (M1). The domain and the wire format never contain OS paths.
- Relations (`parent`, `child`, `contains`, `isAncestorOf`, `relativeSegments`) are domain functions
  with property tests (fast-check) for round trips and containment.

### Mounted roots (owner decision, 2026-12-19)

Archives (and other files a plugin VFS provider can open) are browsed as folders. They become
temporary mounted roots, and the path model carries them without a second path type:

- A mounted root's id is derived from its source file and provider: `<source wire path>//<providerId>`,
  for example `media:/a/b.zip//acme-zip.zip`; `providerId` is `<pluginId>.<providerId>` and contains
  no `/` or `:`. A path inside it is `media:/a/b.zip//acme-zip.zip:/dir/file`; nesting chains further
  (`.../b.tar//acme-tar.tar:/x`), at most 8 levels.
- The format is unambiguous because `//` never occurs in a valid path (empty segments are rejected):
  `parseWire` splits at the last `//`, parses the source recursively, and requires the source to be a
  file path, not a root.
- `RootId` stays one branded string type, so every map or capability lookup keyed by root id works for
  mounts unchanged. `parseConfiguredRootId` accepts configured ids only (configuration); `parseRootId`
  accepts both forms. `mount.ts` builds and inspects mounted ids (`mountRootId`, `mountSpecOf`,
  `mountChain`, `configuredRootOf`, `pathLineage`).
- Deterministic ids make mounts stateless across restarts: a tab or an interrupted job naming
  `media:/a.zip//acme-zip.zip:/dir` recreates the mount on access. Their lifetime (who holds them,
  idle closing) is an application state model, not part of the path.
- Plan validation treats a path in a mount as depending on its source lineage (`pathLineage`):
  removing the archive or an ancestor, or writing the archive earlier in the same plan, invalidates
  later reads from it.

## Alternatives considered

- Plain strings with a normalising helper: every caller would have to remember to normalise; a branded
  value object makes invalid paths unrepresentable.
- OS paths in the core with a "jail" check at the edge: leaks platform details into the domain and the
  UI, and makes SFTP or other providers awkward.
- Mounts with opaque, generated ids (`~m1`) registered by an API call: tabs, jobs and plans would need
  a separate mount descriptor to survive a restart, and every client would have to re-register and
  rewrite paths. Rejected in favour of derived ids.
- A structured root reference (`{ kind: "mount", source, provider }`) instead of a string id: cleaner
  typing, but every `RootId`-keyed lookup and the wire format would change. Rejected; `mount.ts` gives
  the structured view on demand.
- `!` as separator (`a.zip!/dir`, Total Commander style): `!` is a valid file name character, so it
  would be ambiguous.

## Consequences

- An SFTP or cloud `VfsProvider` gets the same path model without domain changes.
- Case-insensitive roots are a capability of the root; conflict detection uses it (M1 to M3).
- `pathKey` of a path in a mount folds the whole text, source part included, when the mount is
  case-insensitive; this errs towards reporting a conflict. Two spellings of the same archive on a
  case-insensitive root give two mount ids (both read-only, so harmless; noted for writable mounts).
- Mounted root ids can be long (up to the 32 KiB path limit of the wire format).
