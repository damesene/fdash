# ADR-0004: VfsPath model

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

Every file operation names locations inside configured roots. OS paths differ per platform, can
escape a root (`..`, symlinks) and must never reach the browser (brief sections 5 and 12).

## Decision

- A location is a `VfsPath`: a `RootId` plus a list of validated `EntryName` segments. The class has a
  private constructor; instances come only from `VfsPath.root`, `fromSegments`, `parse` (text starting
  with "/") or `parseWire` (`<rootId>:/<path>`, split at the first colon), and are frozen.
- `EntryName` rejects empty names, `.`, `..`, `/`, NUL and strings that are not well-formed UTF-16.
  Names are compared byte for byte: no Unicode normalization; names the platform cannot represent are
  reported as unsupported entries (decisions-log, Q2 A).
- Only `adapters-node` maps a `VfsPath` to an OS path, and checks containment against the real path
  of the root there (M1). The domain and the wire format never contain OS paths.
- Relations (`parent`, `child`, `contains`, `isAncestorOf`, `relativeSegments`) are domain functions
  with property tests (fast-check) for round trips and containment.

## Alternatives considered

- Plain strings with a normalising helper: every caller would have to remember to normalise; a branded
  value object makes invalid paths unrepresentable.
- OS paths in the core with a "jail" check at the edge: leaks platform details into the domain and the
  UI, and makes SFTP or other providers awkward.

## Consequences

- An SFTP or cloud `VfsProvider` gets the same path model without domain changes.
- Case-insensitive roots are a capability of the root; conflict detection uses it (M1 to M3).
