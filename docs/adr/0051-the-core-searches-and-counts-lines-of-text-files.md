# ADR-0051: The core searches and counts lines of text files for a viewer

- **Status:** Accepted (owner, 2026-12-25)
- **Date:** 2026-12-25

## Context

The text viewer is to work with files of hundreds of MB (`docs/progress/large-text-viewer-plan.md`). It holds only the
surroundings of the place shown. Three things need the whole file: search, "Go to line", and the number of the first line shown.
Done in the page, each of them moves the whole file over the network. The owner decided on 2026-12-25 that the server
does them, as a function of the core and not as a plugin task.

The rules it has to keep: the server process does no bulk file I/O, a long operation runs in a process of its own and
can be killed (principle 3), file content never travels in JSON messages between processes (principle 15), every use case asks
the access policy (ADR-0016), and a page reads files only when its plugin has `permissions.fs: "read"`.

Measured (2026-12-25, Windows workstation in use by others): a small Rust program with the crates `regex` and `memchr` read 500 MiB
from the file cache, counted its lines and searched it ignoring case in 55 to 215 ms. A worker process of the core sends its first message after 5 ms on a
quiet machine (docs/benchmarks, 2026-12-24) and 11.5 ms on this one. So one process for each request is cheap enough.

## Decision

### The interface

1. **Frame call** `text.url { path } -> { url, expiresInSeconds }`, capability `frame.text`, for viewers whose plugin may
   read files, with the rules of `file.url`. The URL carries a signed token of a kind of its own, so neither token
   does the work of the other. The SDK wraps it as `page.text(path)` with `lines()` and `matches()`; a page
   never builds the addresses.
2. **Routes**, reached with the token alone and with the headers of `/fs/cap` (any origin, no cookies). Both answer with a stream of
   JSON lines, each a schema in `contracts`:
   - `GET /fs/text/lines?token&encoding&byte=` or `&line=`: the line that holds a byte, or where a line starts.
     Answer `line { line, byte }`, with `lines` (how many there are) once the whole file is counted. A number past the end answers the last line.
   - `GET /fs/text/matches?token&encoding&query&matchCase&from&to&direction&limit`: the places of the first `limit` matches (at
     most 10,000) as `match { byte, bytes }`. With `limit=0` it counts: `part { byte, bytes, matches }` for each part of
     the file that has any.
   - Both may send `waiting`, `progress { read, of }` at most four times a second, and end with `end { size, matches? }` or
     `error`. What fails before the first line is an ordinary error answer.
3. **Versions.** These are additions: HTTP API 6.3.0, plugin API 0.6.1 (ADR-0020, ADR-0048). A viewer that cannot do without them says `"api": "^0.6.1"` and
   requires `frame.text`, so an older core refuses it by name. There is no second way in the page.

### Where it runs

4. **One process for each scan**: the executable of the core as a worker, with a new kind `textScan` in the worker protocol,
   started by a new port `TextScanner`. It reads, counts, compares and sends numbers, never text. It gets the one root,
   read-only. The server process keeps only the numbers.
5. **Not a job.** A scan changes nothing, belongs to a page and ends with it, so it is not queued with jobs, not stored
   and not in the list of jobs, like a rendition (ADR-0034). The user sees it where they started it, with progress and Stop. This is an
   exception to "every long operation is a job", but not to its purpose: the process is separate and killable.
6. **The request is the life of the scan.** When the answer's reader goes away (Stop, a new query, the page or tab closed, the
   connection lost), the process is killed. It also ends when the plugin is disabled and with the server.
7. **Limits.** Four scans at a time for the whole core; more wait in the order they came and are told so (`waiting`). A query has 1 to 1,000 characters
   and no line break. A slow reader holds nobody up: the scan does not wait for it, and what waits to
   be sent is small, because progress is left out meanwhile and places and counts are limited (17). There is no limit of time, as a file may have any size.
8. **Disks that sleep or hang.** The worker's heartbeat and `AwakeDisk` apply as for jobs: waking a disk takes as long as
   it takes, a read that hangs ends the scan with
   `IO_ERROR` and `details.reason` `unresponsive`, a process that dies with `crashed`. Stop works at any time.

### The line index

9. **What it is.** For each step of the file the number of its line breaks, as 32 bits, or "not counted". A step is 64 KiB for files up
   to 64 GiB and doubles beyond, so a file has at most about a million steps (4 MiB). 500 MiB take 32 KB.
10. **Where it lives.** In the memory of the server process, the least recently used files dropped above 32 MiB in all. It is never written to disk: it is
    made again in the time it takes to read the file once.
11. **When it is made.** At the first question that needs it, not when a file is opened, and only as far as the question goes: line 1,000 does not read the
    rest. Every scan reports the steps it read whole, so counting matches fills the index in the same pass. One scan at a time counts for a file, and all who ask wait for it.
    One that was stopped leaves what it counted.
12. **An answer** sums the steps before the place; then a process reads the one step that holds it. With the index there, that is one
    start and at most one step.
13. **A changed file.** The index belongs to a file's identity, size and time, and keeps the 1 KiB before its counted end. If the file is
    larger, is the same file and still has that 1 KiB, it grew: the index stays, except for its last step. Anything else drops it. A file
    that was rewritten in its middle and grew as well is taken for one that only grew, and its numbers may then be wrong.

### What is found

14. **Encodings** are named by the page, which shows the text: `utf-8`, `windows-1252`, `utf-16le`, `utf-16be`. Places are
    always bytes of the file. UTF-8 is searched as it is, and invalid bytes match nothing; the others are decoded part by part. A line ends with a line feed.
15. **Case** is ignored unless `matchCase` is set, by the simple case folding of Unicode. The query is plain text. `memchr`, which
    is in the core anyway, searches the folded text in a time that grows only linearly with it. (Amended 2026-12-26: first the dependency `regex` did it, which made
    the executable 1.1 MB larger for something no query uses. Regular expressions, if they are ever wanted, bring it back.)
16. **Matches do not overlap** and are counted from the beginning of their line, as no query has a line break: so a search from any
    place finds the same ones. Only in a line with more than 1 MiB before that place it counts from 1 MiB before it, and a query that overlaps itself
    (`aa` in `aaaaa`) may be found one letter further. `from` and `to` say where a match has to begin; `direction=back` answers the last ones in
    between, the very last first.
17. **Bounds of the answer.** Places are at most `limit`. Counts come for at most 8,192 parts of a file (1 MiB each up to 8 GiB,
    then larger). So 20 million matches make an answer of some hundred KB at most.
18. **A file that changes during a scan:** size, time and identity are compared at the end. Grown is well, and `end` has the size that was read.
    Otherwise the answer ends with an `error` (`CONFLICT`) with reason `sourceChanged`, and nothing of it enters the index.

### Files in archives

19. A path inside a mount works as in a job: the worker starts the provider's plugin in a sandbox and opens the
    mount itself (ADR-0013). Such a scan costs one or two more processes. Providers may have to unpack from the beginning to reach a place, so there a scan
    always goes forward, also for `direction=back`, and with the index there a question may still
    read from the beginning of the unpacked file. The file of the index is then the outermost archive with the path inside it.

### Access

20. The use case for the URL checks the plugin (enabled, reads files) and the caller's right to read the path. Each use of the URL checks
    both again, and the right to a link's target, as `ReadContentByCapability` and `ReadContent` do. Both routes are in the deny-all test.
21. The query stands in the address, so a proxy may write it into its log. The core logs neither query nor token.

## Alternatives considered

- **Search in the page.** 500 MiB take about 3.5 minutes at 20 Mbit/s, and line numbers would need the same transfer. Two implementations, one for
  small files, would have to agree on case and borders. Rejected by the owner.
- **A plugin task** (ADR-0045). No change of an API, but a job and two processes for each search, answers in values of 64 KiB, and refused in a
  viewer in a window of its own. Rejected by the owner.
- **A quiet job.** It would be stored, queued behind copies in its lane and announced to every window, for work of
  milliseconds that no one wants back after a restart.
- **A process that stays for each open file.** It saves 5 to 12 ms for each request and needs a life cycle: idle limits, a
  pool, what happens on a crash. The index would die with it. `TextScanner` hides this, so it can come if measurements ask for it.
- **The server process scans.** The fastest and simplest, and against principle 3: a hanging disk would hold its threads.
- **Answers as events of the WebSocket.** They need a subscription, an end and a relay through the app to the page. An answer that streams has all of
  it, and closing it is the cancel.
- **The index on disk or in SQLite.** It saves one pass after a restart and needs cleaning, a version and a writer.

## Consequences

- Any viewer plugin can search and number lines, not only the built-in one.
- The first question about the end of a file on a slow disk takes one reading of the file (500 MiB at 150 MB/s: about 3.5 s, computed).
- A proxy that holds answers back delays progress and the first match until the scan ends; the header `X-Accel-Buffering: no` tells nginx not to.
- The worker protocol gets a new version, and conformance cases cover killed scans, closed readers, bad disks and mounts.
- In the desktop app closing the answer reaches the core as `scheme.cancel` over the core link, which drops the request
  as a closed connection does.
