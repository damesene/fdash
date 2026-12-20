# M1 plan: domain and read path

Status: done. Reviewed (`m1-review.md`), findings fixed, tagged `m1-done`.

## Acceptance criteria (brief section 16)

- [x] Listing a generated 10,000-entry directory takes under 500 ms in the integration test.
- [x] All traversal tests pass.
- [x] Mutating requests without the CSRF header or with a foreign `Origin` are rejected.

## Work items

| #   | Item                                                                                                                                                                                                                                                          | Status |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | `LocalVfsProvider` read side: `list` (raw byte names through `readdir` with `encoding: "buffer"`, `lstat` per entry with bounded concurrency), `stat`, `read` with ranges, `freeSpace`; root confinement re-checked on every call (real path inside the root) | done   |
| 2   | `LocalVfsProvider` mutation primitives return `UNSUPPORTED` until M3; `LocalRootRegistry.provider()` returns real providers; `sameDevice` compares device ids                                                                                                 | done   |
| 3   | Root capability probing at startup: case sensitivity, looked up inside the root without writing (platform default when undecidable). Symlink and POSIX permission support need a write to probe and move to M3, where roots are written                       | done   |
| 4   | Read use cases in `createUseCases`, each with an access probe: `GetRoot`, `ListDirectory` (hidden filter), `StatEntry`, `ReadContent`                                                                                                                         | done   |
| 5   | HTTP endpoints `getRoot`, `listDirectory`, `stat`, `content` (streamed, `Range`, attachment or sandbox CSP for active content, RFC 6266 file names); DTO mapping of byte names                                                                                | done   |
| 6   | Security tests: `..` and separators in names, percent-encoded separators, symlink escape (listed, never followed out of the root), symlink swapped in on disk, unknown root, CSRF header and `Origin` on every mutating route, active content headers         | done   |
| 7   | Integration test: 10,000-entry directory listed through HTTP under 500 ms                                                                                                                                                                                     | done   |
| 8   | `CoreClient` read calls (`getRoot`, `listDirectory`, `stat`, `contentUrl`) with strict query encoding; the browsing UI itself is M2 (rule 8: state in the web-core model)                                                                                     | done   |
| 9   | Review per `review-checklist.md`, fixes, tag `m1-done`, push, preview container on 10.102.0.10:8090 with dummy data                                                                                                                                           | done   |

## Risks

| Risk                                                                   | Mitigation                                                                                                     |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Node has no `openat`/`O_NOFOLLOW` per path component, so a check races | Check the real path on every call and again before use; document the residual race in ADR-0004.                |
| `lstat` of 10,000 entries is slow on network storage                   | Bounded concurrency; the acceptance test runs on local disk; listing pages (C5) are ready for later streaming. |
| Byte names through string APIs lose bytes                              | Use `Buffer` paths end to end in the adapter; property test with invalid UTF-8 names on disk.                  |
