# Scans of text files (ADR-0051)

Part of the [architecture overview](../architecture.md).

A viewer that shows a part of a large text asks the core for what needs the whole file. The core answers places and
numbers, never text; the page reads the text it shows with ranges of the content URL.

- **The page's way.** `page.text(path)` (`plugin-sdk/src/page-text.ts`) gets a URL with the frame call `text.url` (capability `frame.text`) and
  keeps it by the rule of `fileAccess`. `GET /plugins/:id/text-url` (`CreateTextUrl`) signs a token of a kind of its own
  (`k: "text"`, `use_cases/file_capability.rs`), so it reads no content and a token for the content starts no scan.
- **The answer** of `GET /fs/text/lines` and `GET /fs/text/matches` is a stream of JSON lines (`contracts/src/http/text-scans.ts`: `waiting`, `progress`, what was
  found, `end` or `error`). A failure before the first of them is a normal error body. Closing the answer ends the scan, over HTTP and over the core link.
  `core-api/src/streams/text_scans.rs` writes it and `fdash-application`'s `text_scans/scan_news.rs` feeds it: the scan runs in the
  background and never waits for a slow reader.
- **One process for each scan.** The port `TextScanner` starts a worker (`ProcessTextScanner`, job kind `textScan`, id `scan-<uuid>`) with
  the one root, read-only. `fdash-job-runtime` `text_scan/` reads and counts. It is not a job: nothing is stored or announced, and it is
  killed as soon as nobody listens. At most four run (`MAX_SCANS`), the others wait in the order they came. Heartbeats
  and sleeping disks are those of jobs; a scan that hangs or dies is an `IO_ERROR` with a reason.
- **Search** (`text_scan/search.rs`, `found_text.rs`): `GET /fs/text/matches` finds the first or the last matches of a plain text between two places, or counts
  them for each part of the file. `memchr` searches the bytes of UTF-8; other encodings are decoded part by part with their
  places kept (`decoded_text.rs`). To ignore case, text and query are folded first (`folded_text.rs`): the simple case folding of Unicode, one character for one, alike in every
  language. So `ς`, `σ` and `Σ` are one letter, `ß` is `ẞ` but not `ss`, and the Turkish `İ` and `ı` are only themselves, never `i` or `I`. Back, it reads a megabyte of whole lines at a time from the end on; in an archive it always goes forward. A search
  that goes forward reports the line breaks of the steps it reads whole too, so it fills the line index.
- **The line index** (`text_scans/line_index.rs`): the number of line breaks of each step of 64 KiB, in the memory of the server, for the files used
  last (`text_indexes.rs`, 32 MiB). It is filled as far as a question goes, by one scan at a time for a file. A question
  is then answered by the sum of the steps before the place and a scan of the one step that holds it.
- **Files that change.** An index belongs to a file's identity, size and time and to its encoding's width. A larger file with the same
  1 KiB before the counted end only grew. A worker that finds other bytes there says `otherBeginning`, and the index is made
  anew once; one whose file was changed meanwhile says `sourceChanged`, which the page hears.
- **Files in archives** are opened by their plugin in a sandbox of the scan's process, as in a job (ADR-0013). The index then belongs to the outermost archive too.
- **Access.** Both use cases ask `AccessPolicy` for the path and a link's target; the plugin has to be enabled and to have `permissions.fs`, at the
  URL, at each use and while a scan runs.
