# Large folders: a listing in parts

Plan, 2026-12-26, on `dev` at `8a72fba3`, with [ADR-0057](../adr/0057-a-listing-is-streamed-in-parts.md) (Accepted by the
owner on 2026-12-26, answers in section 9). It merges after 0.11.0; section 10 says what is built. "Measured" is a
throwaway trial on the Windows workstation: release core, headless Chromium, private memory of one process, medians. Two
other agents used the machine, so times moved by up to 1.8 times between series; compare within a table. Memory hardly moved. "Estimate" is not measured.

Sizes are guesses of changed lines with tests: S under 300, M 300 to 1,000, L 1,000 to 2,000.

## 1. Recommendation

1. **Draw only the drawn rows** (step 1, S). Today every row of a folder is formatted and translated before the first is
   shown. This is the largest single cost in the web app and needs no change of the core or the API.
2. **The core streams a listing in parts, in a compact shape** (steps 2 and 3, M each). One request, one way for every
   folder size. The client still holds all entries, so sorting, filter, marks and the scrollbar stay as they are.
3. **Compress answers over HTTP** (step 4, S). It matters most for a server that is far away.
4. **No pages with a window of rows (B) and no hybrid (C).** They would save about another 25 to 45 MB (estimate) at
   100,000 files and would rewrite cursor, marks, filter and jobs.

Measured for 100,000 files, three alternating rounds of three runs:

| Web app, 100,000 files                  | Today    | Step 1   | Steps 1 to 3 (trial) |
| --------------------------------------- | -------- | -------- | -------------------- |
| Enter to the first rows on the screen   | 2,191 ms | 1,413 ms | 603 ms               |
| Page process, folder open (idle: 82 MB) | 225 MB   | 189 MB   | 154 MB               |
| Page process, peak                      | 283 MB   | 254 MB   | 154 MB               |
| JavaScript heap after a collection      | 71 MB    | 53 MB    | 39 MB (9 without it) |
| Core, peak (idle: 12 MB)                | 108 MB   | 108 MB   | 14 MB                |

In a quieter series the first rows took 1.25 to 1.47 s today, 1.08 s with step 1 and 0.50 s with the stream. The trial's
stream came from a small program around the real `LocalVfs`, not from the core, and was not validated; checking the
compact shape with zod adds 32 ms.

## 2. Where time and memory go today

100,000 files and folders with varied names, `GET /fs/list`, 19.8 MB of JSON. The first three rows are the core (450 ms in
all, seen from a client on the same machine); the client's steps were timed alone in Node, the drawing in a CPU profile.

| Step                                                   | Time       | Memory                                       |
| ------------------------------------------------------ | ---------- | -------------------------------------------- |
| Core: read the names                                   | 35 ms      |                                              |
| Core: size and time of each item (4 threads)           | about 310  | entries held: 38 MB                          |
| Core: DTO, JSON, sending                               | about 100  | peak 108 MB; back to 14 MB afterwards        |
| `JSON.parse`                                           | 48 ms      | 37 MB, garbage after the check, and the text |
| zod check (makes a second copy)                        | 94 ms      | 38 MB, **kept** in the query cache           |
| Rows of web-core                                       | 4 ms       | 12 MB, kept                                  |
| Sort by name (the core sends them ordered by name)     | 84 ms      | 1 MB                                         |
| **Format and translate every row (`TabList`)**         | **420 ms** | 27 MB, kept                                  |
| React, layout, drawing about 40 rows                   | small      |                                              |
| Load again (window focus, end of a job): compare equal | 90 ms      | everything above except drawing runs again   |

- 250 of the 420 ms are `t()`: the texts "read-only" and "parent folder" are looked up again for every row.
- The page blocks twice, for about 0.2 and 0.6 s.
- The JSON is not the main part of what stays: in the web app it is a peak. Kept are the checked copy, the rows and the
  formatted rows. For the native app and the core the one answer **is** the main part.
- Scrolling 60,000 pixels adds about 50 MB to the page **in a folder of 1,000 files too** (82 to 134 MB): it does not belong
  to the listing. It is the elements of rows scrolled away, until the browser collects them (section 10). So part of
  Electron's step from 365 to 510 MB will stay.
- Folders are not watched. The listing is loaded again after jobs, on reconnect and when the window gets the focus.
- On Windows the size and time come with the names for nothing, but NTFS may have old ones there; the decision of
  2026-12-24 not to use them stands. A `stat` per item is the floor of the core's time.

| Entries | JSON    | Core   | Client alone (parse, check, rows, sort) | First rows | Page process, open |
| ------- | ------- | ------ | --------------------------------------- | ---------- | ------------------ |
| 1,000   | 0.19 MB | 7 ms   | 3 ms                                    | about 50   | 82 MB (as idle)    |
| 10,000  | 1.95 MB | 34 ms  | 19 ms                                   | about 200  | 106 MB             |
| 100,000 | 19.8 MB | 450 ms | 230 ms                                  | about 1400 | 229 MB             |

The Electron app was measured later (section 10). Before the change its answer passed the main process and a
message port as one text of 20 MB on top of the above.

## 3. What needs all entries today

| What                                   | Where                                                        | With a window of rows it would need                      |
| -------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------- |
| Sorting                                | web-core `viewEntries`, locale of the UI, numeric            | the same order in the core (ICU data) for each language  |
| Type to filter                         | `narrowView`; the core's `filter=` until the listing arrived | a request for each key pressed                           |
| Marks: ranges, all, invert, painting   | a list of names (`rangeNames`, `selection.all`)              | "all but these" as a mark, in the model and in job plans |
| Jobs, copy, drag                       | the paths of the marked rows                                 | plans made from such a mark                              |
| Status line                            | `selectionSummary`, `itemCount`                              | totals from the core                                     |
| Cursor: moves, Home, End, folder left  | an index in the rows                                         | asynchronous commands; today they are synchronous        |
| Place kept on a reload                 | `cursorAfterRowsChange` compares old and new rows            | the core to know the old listing                         |
| Scrollbar                              | the number of rows                                           | only the total                                           |
| Plugin columns, thumbnails, file hints | already asked for the blocks in view                         | nothing                                                  |
| Drop targets, F3, menus                | the row under the cursor or pointer, by name                 | that row to be loaded                                    |
| Archives and other mounts              | the provider's own pages, no order                           | everything read before the first sorted page             |

There is no jump by letter; type to filter replaced it.

## 4. The options

### 4.1 Compared

100,000 entries unless said otherwise. Desktop is the page plus the core.

|                          | D only (step 1) | A: stream of compact parts | B: pages and a window                       | C: hybrid      |
| ------------------------ | --------------- | -------------------------- | ------------------------------------------- | -------------- |
| First rows               | 1,413 ms        | 603 ms                     | about 400 ms (estimate): all must be sorted | as A or B      |
| Page, open               | 189 MB          | 154 MB                     | about 85 MB (estimate)                      | as A or B      |
| Core while it is open    | 14 MB           | 13 MB                      | 35 to 50 MB (estimate), for each tab        | as A or B      |
| Desktop, together        | 203 MB          | 167 MB                     | 120 to 140 MB (estimate)                    |                |
| 10,000: first rows, page | 167 ms, 111 MB  | 90 ms, 88 MB               | about as A                                  |                |
| 1,000: first rows, page  | 76 ms, 82 MB    | 60 ms, 79 MB               | the same                                    |                |
| Folder changes           | as today        | as today                   | a snapshot with a lifetime, or rows jump    | both           |
| Over a slow line         | as today        | see 4.4                    | small first answer; blank rows on jumps     | both           |
| API                      | none            | one new route              | sort, window, totals, marks, snapshots      | both           |
| New logic in web-core    | none            | about 40 lines             | most of listing, marks and commands         | both, switched |

### 4.2 A: how the parts are sent

| Way                                             | All entries | Core peak | Note                                            |
| ----------------------------------------------- | ----------- | --------- | ----------------------------------------------- |
| One JSON answer, today                          | 450 ms      | 108 MB    |                                                 |
| The contract's `limit` and `cursor`, 5,000 each | 1,309 ms    | 26 MB     | the core reads all names again for each page    |
| The same with 20,000 each                       | 754 ms      | 35 MB     | five round trips; web app no better than step 1 |
| **One streamed answer, compact parts of 4,096** | **300 ms**  | **14 MB** | first part after 60 ms; the names are read once |

The times with `limit` include reading the JSON in the client (about 50 ms), the others do not.

A part names its columns once: `{ names, kinds, sizes, times }` for its entries, the folder's path only at the start, rare
fields (mode, link target, number of children, a shown name that differs) only where they exist. That is 5.2 MB instead of
19.8. Parsing takes 13 ms instead of 48 and the check 32 instead of 94, without a second copy of each entry.

### 4.3 B and C: why not

- B moves the memory: the core has to keep what it sorted (38 MB as its entries are now, 22 MB in a lean form) for each
  open folder, or read the folder again (350 ms) for every jump of the scrollbar. In a desktop app both are the same RAM.
- Every rule of section 3 changes from "look at the rows" to "ask and wait". In web-core that is large new logic, which the
  Rust app logic would then need as well: written twice.
- C needs A for small folders and B for large ones, so each command has two implementations and two sets of tests.
- B is worth another look for folders of a million files. Then the place for it is the core and the Rust app logic, not
  web-core. Nothing in A stands in the way.

### 4.4 A slow connection

Calculated for 20 Mbit/s, transfer alone, from measured sizes (gzip level 1, 21 to 25 ms of processor time for 100,000):

| Entries | JSON today      | JSON, gzip     | Compact parts  | Compact, gzip   |
| ------- | --------------- | -------------- | -------------- | --------------- |
| 1,000   | 0.19 MB, 0.08 s | 28 kB, 0.01 s  | 50 kB, 0.02 s  | 18 kB, 0.01 s   |
| 10,000  | 1.95 MB, 0.8 s  | 0.25 MB, 0.1 s | 0.51 MB, 0.2 s | 0.16 MB, 0.06 s |
| 100,000 | 19.8 MB, 7.9 s  | 1.21 MB, 0.5 s | 5.2 MB, 2.1 s  | 0.91 MB, 0.4 s  |

Neither the core nor the Caddy example in `deploy/` compresses today, and each return to the window sends the whole listing
again. (The small compact, gzip values are for level 6.)

### 4.5 What it means for the three apps

- **Web app:** section 1.
- **Electron:** the same page, and the stream goes through the `fdash:` scheme in pieces of at most 256 KiB with credit, as
  file content does. The main process no longer handles a text of 20 MB. Measured in section 10.
- **Native app:** measured with a lean list of entries in Rust, using the core's own JSON reader:

| Reading 100,000 entries      | Time          | Peak   | Kept  |
| ---------------------------- | ------------- | ------ | ----- |
| One JSON answer, as today    | 184 to 355 ms | 117 MB | 22 MB |
| The same entries in 20 parts | 157 to 233 ms | 27 MB  | 22 MB |
| Compact parts                | 20 to 26 ms   | 25 MB  | 25 MB |

Its core process loses its peak too. The link code already reads streams for the content of files.

- **Written twice until the web app takes the Rust app logic** (after the native app, owner 2026-12-26): only turning a part
  into rows, about 40 lines in TypeScript and as many in `app-model`. The route, the parts, the compression and step 1 stay.
  Afterwards the bytes go to the WebAssembly module as they are and the check in zod for this route goes away.
- Sorting, building rows, filter and marks in web-core are **not** optimised here. They wait for the Rust logic.

## 5. Behaviour to keep and to decide

- **Order.** Parts come in the order of names the core has today: names are read and sorted first, then looked up part by
  part. Archives come in the pages and the order of their provider.
- **First rows.** The list is shown when the last part is there, sorted once. Showing parts as they come would let rows jump
  under the pointer. Until then the status line can count what arrived.
- **Changes meanwhile.** As now: an item that goes away between its name and its look-up is left out, one that comes later
  is seen at the next load. No snapshot, so nothing to expire.
- **Ends.** The last line is `end` with the number of entries, or `error`. An answer without either has failed: the rows
  shown before stay, as for any failed reload. A failure before the first part is a normal error answer.
- **Giving up.** Closing the answer stops the reading (leaving the folder does it).
- **Slow readers.** (Built better than planned.) The next part is read when the client took the one before. No thread for
  disk calls is held in between, and what waits is one part and the names.
- **The JSON route stays** for plugins, the folder picker, small tools and the `filter` option.

## 6. Steps

Each step is merged alone and leaves everything working.

| Step                                | Size | What changes                                                                                                                                                                                                                                                                                            |
| ----------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Draw only drawn rows             | S    | `FileList` (ui-kit) takes `count` and `rowAt(index)` instead of `rows`; `TabList` formats a row when it is drawn and looks its fixed texts up once. No API, no web-core                                                                                                                                 |
| 2. The core streams a listing       | M    | `BlockingVfs` and `VfsProvider` list in parts (`LocalVfs`: part by part; mounts: a provider's page is a part); use case with `AccessPolicy`; stream route `GET /fs/list/parts` with JSON lines, as the text scans have (ADR-0051); contract, generated Rust types, API 6.4.0 with fingerprint and cases |
| 3. The web and Electron apps use it | M    | An adapter in `apps/web/src/infrastructure/` reads and checks the lines, one function makes rows, the query cache keeps rows instead of DTOs. TanStack's deep comparison is replaced by one of the few fields a row has, so a reload that changed nothing still draws nothing                           |
| 4. Compression over HTTP            | S    | gzip in `fdash-server` for JSON and JSON lines when the browser accepts it, flushed at each part (`flate2` is in the workspace already); never on the desktop link, never for file content                                                                                                              |
| 5. The native app uses it           | S    | `Exchange` in `app-model` takes parts, `core-link` hands them over. On its own branch                                                                                                                                                                                                                   |
| 6. "Nothing changed" (optional)     | S    | `end` carries a tag of the content; with `known=<tag>` the core answers `same` instead of the parts. Saves the transfer and the check at each return to the window, not the reading of the folder. Needs a parameter more, so better decided before step 2 is released                                  |

Steps 1 and 4 do not depend on the others. Nothing here has to be in HTTP 6.3.0 before it freezes: the route is an addition.

## 7. Tests

- Step 1: `panel-parts.test.tsx` also counts the rows formatted when a folder of 10,000 opens: no more than the drawn ones.
- Step 2: the parts together equal the JSON listing (property test over in-memory folders, and `LocalVfs` with real files:
  names that are not UTF-8, hidden items, links); an item removed meanwhile; giving up stops the look-ups; an error in the middle;
  a mount whose cursor repeats; deny-all access. Conformance cases for the route on HTTP and the desktop link.
- Step 3: a stream cut without `end` keeps the rows; lines cut anywhere, also inside a character; an e2e test of a folder
  with 10,000 files. The Electron app is measured before and after (section 10).
- Step 4: the same bytes after unpacking; the first part arrives before the last is made; no compression without `Accept-Encoding`.
- `pnpm bench:core` gets `list-large-parts` beside `list-large`, with memory.

## 8. Risks

| Risk                                                                          | Answer                                                                                                            |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Two routes answer a listing and may differ                                    | One use case makes the parts; the JSON answer joins them. The property test compares both                         |
| The port changes for every provider                                           | A default that gives the whole listing as one part; only `LocalVfs` and mounts do better                          |
| A proxy collects the stream                                                   | It then behaves as today, one answer. `x-accel-buffering: no` as for the text scans                               |
| Small folders in Electron get slower through the scheme than through the port | Measured (section 10): they do not, except the first folder after the start while thumbnails load, by about 14 ms |
| Many children counts or links make parts slow                                 | The same time budget as now, for the whole listing                                                                |
| Memory of the trial does not carry over                                       | Repeated after step 3: section 10                                                                                 |

## 9. Questions for the owner

Answered on 2026-12-26: all as recommended. Nothing of this goes into 0.11.0. Condition: the scrollbar has to match the real
size of the folder as well as possible, shown by tests of its length and place, of jumps, reload, filter and density.

1. **Is about 155 MB instead of 225 MB for the page enough, or must it be near 85 MB, which only pages (B) give?**
   Recommended: enough. B costs most of the listing logic, twice, and moves part of the memory to the core.
2. **Step 1 before 0.11.0?** Recommended: yes. It is small, touches no API and removes a third of the waiting. (Decided
   otherwise with the answers: after it.)
3. **Compression in the core (step 4) or only in the Caddy example?** Recommended: in the core, so every installation has
   it; a line in the example can come at once.
4. **"Nothing changed" (step 6) with steps 2 and 3?** Recommended: yes for the tag in the route, so the contract is complete;
   the web app may use it later.
5. **Rows only when the folder is complete, with a running count before?** Recommended: yes, so rows never jump.

## 10. What is built

**Step 1**, on `feat/listing-drawn-rows`. 100,000 files, medians of three alternating rounds of three starts each:

|                                | Before   | After    |
| ------------------------------ | -------- | -------- |
| First rows                     | 1,621 ms | 1,070 ms |
| Private memory of the page     | 230 MB   | 188 MB   |
| Its peak                       | 294 MB   | 253 MB   |
| JavaScript heap, after a sweep | 71 MB    | 53 MB    |

The scrollbar went wrong from this many rows on (measured, headless):

| Height of a row                          | 28 px     | 36 px   | 44 px   |
| ---------------------------------------- | --------- | ------- | ------- |
| Chromium, one device pixel to one        | 1,198,372 | 932,067 | 762,600 |
| Chromium, two to one                     | 599,186   | 466,033 | 381,300 |
| Chromium, three to one                   | 399,457   | 310,689 | 254,200 |
| Firefox (the list did not scroll at all) | 639,132   | 497,102 | 406,720 |

It is solved in `row-window.ts` (`scroll-scale.ts`, `row-scroll.ts`), so the record tables of plugins have it too. Tried with
a million rows of each height in Chromium (one and three device pixels to one) and Firefox: end, middle, wheel, a press on
a row, twice as many rows, a filter; in Chromium also the thumb dragged with the mouse. Tests: `scroll-scale.test.ts`,
`row-scroll.test.ts`, `list-scrollbar.spec.ts` (both layouts), `mobile-list-scrollbar.spec.ts`, `desktop-filter.spec.ts`.

After the review the limit follows the ratio of the pixels, the ends got room for the wheel and a fling is told from the
thumb. Tried again in Chromium at 1, 3, 5 and 8 device pixels to one and Firefox at 1 and 3, with a million rows of 28 px: the end and
the middle, twelve notches of the wheel at the end (each of 120 px in Chromium), wheel events while the page was too busy to
draw; in Chromium also the thumb dragged with the mouse after a wheel, and the ratio changed while the list was open. In
headless Firefox the thumb could not be pressed.

**Steps 2, 3, 4 and 6**, on `feat/listing-in-parts` on top of it ([listings](../architecture/listings.md)). Release core, headless
Chromium, medians. 100,000 files: three alternating rounds of three starts; the others: two.

|                                   | Before        | Step 1        | All          |
| --------------------------------- | ------------- | ------------- | ------------ |
| 100,000 files: first rows         | 1,846 ms      | 1,289 ms      | 709 ms       |
| Private memory of the page (peak) | 230 (296) MB  | 189 (257) MB  | 148 (167) MB |
| JavaScript heap, after a sweep    | 71 MB         | 53 MB         | 40 MB        |
| Core, peak                        | 109 MB        | 109 MB        | 34 MB        |
| 10,000 files: first rows          | 215 to 251 ms | 156 to 157 ms | 91 to 101 ms |
| 1,000 files: first rows           | 52 to 73 ms   | 53 to 62 ms   | 50 to 62 ms  |

The empty page alone took 66 MB with the last build and 82 with the two before; why was not looked into, so up to 16 MB of its
gain may not come from the listing. The core peaks at 34 MB, not at the 14 of the trial.

After the review thumbnails read only the rows in view. 100,000 other files, before and after, medians of three alternating
rounds of three starts: heap after a sweep 40 and 22 MB, private memory of the page 148 (peak 162) and 138 (138) MB, first
rows 399 and 393 ms, the core's peak 34 MB both times.

| 100,000 files, a client on the same machine | First bytes | All    | Bytes   |
| ------------------------------------------- | ----------- | ------ | ------- |
| `GET /fs/list`                              | 561 ms      | 580 ms | 19.8 MB |
| The same in gzip                            | 505 ms      | 516 ms | 1.29 MB |
| `GET /fs/list/parts`                        | 66 ms       | 394 ms | 5.26 MB |
| The same in gzip                            | 71 ms       | 405 ms | 0.83 MB |
| With `known`, unchanged                     | 401 ms      | 401 ms | 57 B    |

### The Electron app

Measured 2026-12-26 on Windows with packaged release builds: c8f372e7 (the listing as one message over the port) and c1a4d71e
(in parts over the `fdash:` scheme). Time from the Enter key to the drawn rows, median and middle half:

| Files   | Message port              | In parts               |
| ------- | ------------------------- | ---------------------- |
| 10      | 19.6 ms (19.4 to 19.9)    | 19.6 ms (19.1 to 20.0) |
| 100     | 20.6 ms (20.4 to 20.9)    | 20.8 ms (20.6 to 21.3) |
| 1,000   | 38.8 ms (38.2 to 39.2)    | 23.8 ms (22.6 to 26.4) |
| 10,000  | 131 ms (126 to 135)       | 57 ms (56 to 57)       |
| 100,000 | 1,294 ms (1,112 to 1,821) | 411 ms (371 to 502)    |

Up to 1,000 files 48 openings before and 30 after, half of that for 10,000. For 100,000 it is 12 each with the whole range,
because other builds ran beside most of them.

| While 80 thumbnails load                   | Message port | In parts |
| ------------------------------------------ | ------------ | -------- |
| 10 files, the first folder after the start | 33.6 ms      | 47.2 ms  |
| 10 files, after other folders              | 37.2 ms      | 37.0 ms  |
| 100 files, after other folders             | 39.5 ms      | 41.3 ms  |
| 1,000 files                                | 53.5 ms      | 43.6 ms  |
| 10,000 files                               | 160 ms       | 64 ms    |

- **One case is slower:** the first folder after the start while thumbnails load, by about 14 ms. It stays: the client cannot
  know that a folder is small before it lists it, and small listings sent in one piece brought no measurable gain.
- With 100,000 files open all processes hold 199 MB instead of 360: the page 111 instead of 227, the main process 37 instead of
  80. After scrolling to the end 614 instead of 745.
- **Limits:** the screen was locked and a frame took 18 to 21 ms, so a difference below one frame does not show (with 10 files the
  rows were ready about 3 ms later but drawn in the same frame). Windows only.

### Memory while scrolling

Scrolling 100,000 files to the end in 13 s takes the page from about 110 to 440 to 500 MB, before and after this change alike.
A folder of 1,000 files scrolled up and down does the same (70 to 250 MB). It is garbage, and it is given back:

| Page, private memory (2 runs)  | MB       |
| ------------------------------ | -------- |
| Folder open                    | 109, 114 |
| At the end, after 3 s          | 446, 440 |
| After 30 s                     | 100, 101 |
| After 60 s                     | 100, 102 |
| After a forced collection      | 94, 91   |
| Scrolled again, after 3 s      | 417, 394 |
| A third time, after 3 s        | 480, 426 |
| After a forced collection      | 99, 92   |
| Folder left, forced collection | 85, 85   |

- Every scroll grows it again and the peak does not climb: 443 to 521 MB over four scrolls in a row, three times.
- What grows are the elements of rows scrolled away. In a memory dump Chromium's heap for them went from 6 to 322 MB and back to
  18; the JavaScript heap from 61 to 88 and 26, drawn tiles from 6 to 7. The GPU process stays at 38 to 41 MB.
- Nothing holds rows out of sight: up to about 96,000 nodes and 13,000 listeners are counted right after a scroll, about 800
  and 320 after a collection, however far was scrolled.
- The browser gives it back by itself, mostly within 30 s; once 307 MB were left then. A simulated signal of critical memory pressure
  freed nothing within 5 s, so whether real pressure frees it sooner is not known.

### Rows in the elements of others

Since then a row that comes into view is drawn in the element of one that went away (ui-kit `row-slots.ts`). Measured
2026-12-26 on Windows with the packaged core and app of the commit before and of this one, 100,000 files, three alternating starts
with two scrolls each way; median and range. Fast: 500 turns of the wheel of 8,000 pixels in 8 s. Web and phone are Chromium without
a window.

| Fast scrolling | Main thread, before | After              | Frames over 25 ms, before | After       |
| -------------- | ------------------- | ------------------ | ------------------------- | ----------- |
| Electron, down | 5.1 s (4.7 to 5.3)  | 2.2 s (2.0 to 3.2) | 63 (48 to 80)             | 3 (0 to 14) |
| Electron, up   | 4.2 s (2.3 to 4.6)  | 2.2 s (1.9 to 2.8) | 22 (0 to 56)              | 5 (0 to 12) |
| Web, down      | 5.3 s (4.9 to 5.6)  | 2.1 s (1.9 to 3.0) | 101 (63 to 120)           | 1 (0 to 1)  |
| Web, up        | 3.7 s (2.3 to 4.5)  | 2.0 s (1.9 to 2.9) | 12 (0 to 37)              | 1 (0 to 2)  |
| Phone, down    | 6.7 s (6.4 to 7.2)  | 2.2 s (2.0 to 3.9) | 143 (140 to 165)          | 1 (0 to 1)  |
| Phone, up      | 5.0 s (4.2 to 6.8)  | 2.1 s (1.8 to 2.9) | 42 (22 to 144)            | 2 (0 to 3)  |

- **Slow scrolling gains nothing:** 300 turns of 100 pixels take 0.6 to 1.3 s before and 0.5 to 1.4 after; the medians
  in Electron and the web are up to 0.3 s higher after, on the phone about 0.1 s lower. One of 36 slow parts after had 35 late frames, why is not known. Upwards a few rows at a time get new
  elements anyway, because React would move all others for each one used again.
- **Memory stays the same:** the page holds 407 to 561 MB right after a scroll before, 416 to 568 after.

Open: step 5.
