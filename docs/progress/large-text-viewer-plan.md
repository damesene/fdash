# Text viewer for large files: plan

Plan, 2026-12-25, for work after release 0.10.0 (owner), with the owner's answers of the same day. Being built since 2026-12-26 on
`feat/large-text-viewer`; section 9 says what is done. "Measured" means a throwaway page in
headless Chromium 161 on the Windows workstation, sandboxed and with the CSP of plugin pages, or a program run there,
all while other work ran on the machine. "Estimate", "computed" and **(unverified)** mean what they say.

## In short

- A file of at most 2 MiB and 20,000 lines is read whole and scrolls natively, as now. Any other is shown through a
  **window**: the text around the place shown, positions counted in bytes, everything else let go.
- The window scrolls natively (wheel, touch, keys). Only the bars are ours, and the vertical one stands for the whole file.
- **The core searches and counts lines** ([ADR-0051](../adr/0051-the-core-searches-and-counts-lines-of-text-files.md)), in a process for
  each scan. The page never loads a file to search it. The same way serves small files; the page has no search of its own.
- New options "Word wrap" (on) and "Line numbers" (off), switched in the viewer and kept as settings of the plugin
  ([ADR-0052](../adr/0052-a-plugins-page-changes-its-settings.md)).
- A growing file is followed as it changes.
- Ten steps, each merged alone, in three tracks that three people can work on side by side (section 9).

## 1. What was measured

| What                                                                   | Result                                                                                                         |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Highest element                                                        | 33,554,428 px at a pixel ratio of 1, 1.5, 2 and 3. Stacking many elements ends there too                       |
| Height of a log, 800 px wide, 13 px font                               | 1 MiB is 251,000 px, so one native scroll area ends at about 130 MiB                                           |
| Inserting and laying out text                                          | 256 KiB 15 ms, 1 MiB 51 ms, 4 MiB 188 ms, 16 MiB 796 ms; one long line takes about the same                    |
| Laying out again after a change of width                               | 1 MiB 12 ms, 16 MiB 190 ms                                                                                     |
| Window of 7 pieces of 64 KiB in a file of 500 MB, 800 steps of 3000 px | 0 of 234 changes of the window moved the text; at most 10 ms each; a jump 15 ms                                |
| Searching 500 MiB in Rust (`regex`, `memchr`), from the file cache     | 55 to 215 ms with all lines counted, ignoring case, up to 22 million matches                                   |
| First message of a worker process                                      | 5 ms on a quiet machine (benchmark of 2026-12-24), 11.5 ms here                                                |
| Lines as elements with numbers, against plain text                     | 600 lines 10 and 8 ms; 4,200 lines 47 and 19 ms; 20,000 lines 278 and 87 ms                                    |
| Word wrap switched                                                     | 4,200 lines 50 ms; 150 rows of 16 KiB 62 ms                                                                    |
| Selected text with line numbers shown                                  | Has no numbers in it                                                                                           |
| Reading 500 MiB from the core, Node client, no page                    | 4 MiB ranges, two at a time: 1.1 to 1.4 s; one at a time 2.3 s; 1 MiB ranges 4.5 to 9 s                        |
| A worker in a plugin page                                              | Fails from a URL (`SecurityError`, the origin is `null`), from a blob and from a data URL                      |
| A page behind another tab of fdash (`visibility: hidden` on its frame) | `visibilityState` stays `visible`, frames go on; only an `IntersectionObserver` with `trackVisibility` sees it |
| Ctrl+F with the focus in the text                                      | Reaches the page. fdash does not claim it (`pageKeys`)                                                         |

Why 1 MiB ranges are slower than smaller and larger ones was not looked into. Other engines were not measured: Safari is reported to have the same height limit and Firefox a much lower one, 17.9 or
8.9 million px ([Meyer, 2025](https://meyerweb.com/eric/thoughts/2025/08/07/infinite-pixels/),
[Handsontable](https://github.com/handsontable/handsontable/pull/14667)) **(unverified)**.

## 2. The window

**Positions are bytes.** Only they are known after a jump without reading what lies before. They replace the number of
characters in the saved state: `{ "byte": n }`. A state in the old form is ignored (no migration before 1.0).

**Blocks.** The text is a row of blocks, each at most 64 KiB and 1,000 lines, and in a block each line is an element. A
block starts behind a line break.

- _A jump to byte b_ reads the 256 KiB around it, looks back up to 64 KiB for a line break and starts there. In UTF-8 a
  character boundary is found by skipping at most three bytes `10xxxxxx`; in UTF-16 at an even byte that is not the
  second half of a pair; in Windows-1252 every byte is one.
- _A long line_ is cut into pieces of 2 KiB (16 KiB at first, see section 12), at a character boundary, whatever the options are, so switching them cuts nothing anew. It shows a break
  there that is not in the file; the piece that goes on has a mark instead of a number. Copying does not add the break.
- _Unknown heights_ do not matter: nothing is computed from them. Only what is in the window has a height, and the
  browser knows it.

**Moving.** With less than 8,000 px of text left on one side a block is added there, and those further than that from the view are dropped on the other. From 1 MiB on
one screen on each side is enough; only very long lines without wrap come near it. Selected text may stay up to 4 MiB. The
place stays because the block in view is measured before and after and `scrollTop` corrected, with `overflow-anchor: none`: one
way for all browsers. While a finger or its momentum scrolls, blocks above are only touched when less than a screen is left, since setting `scrollTop` may end the momentum on iOS **(unverified)**.

**Memory budget.** For a usual log 130 to 450 KiB of text in the document (it depends on the width of the view), never more than 4 MiB, and 16 MiB of file parts (the least recently used go first).
What the whole page takes is in section 12. The numbers are options of the classes, so tests use small ones.

**Reading.** Ranges of 256 KiB through the SDK's `fileAccess`. A new jump aborts the reads of the last one.

**Small files** keep one document, the native bar, native selection and "select all". They are read whole before the first paint, with their
parts asked for side by side, as all of the file decides the encoding. 20,000 lines cost about 280 ms of layout; a file with more goes to the window, whatever its size.

## 3. The scrollbar

The window's own bars are hidden (`scrollbar-width: none` hides both). Beside it is an element with `role="scrollbar"`, and without wrap a second one below.

- **Mapping.** With `top` the first byte in view, `bottom` the byte behind the last one and `size` the file:
  position = `top / (top + size - bottom)`. It is exactly 0 at the beginning and 1 at the end, needs no height, and
  dragging to `f` puts byte `f * size` at `f` of the view's height, which is the same formula backwards.
- **No drift.** The place is never computed from the bar, except when the user moves it. While the thumb is held it follows
  the pointer; the text follows with the newest place only, and a label says "43 %, 215 MB". On release
  the thumb takes its place from the text shown.
- **Uneven lines** make the thumb a little faster or slower. It never jumps.
- **Mouse:** drag, a press beside the thumb goes one page, held it repeats. **Touch:** the thumb has the finger-sized
  target of `--fd-control-height`. The text itself scrolls natively with momentum.
- **Keyboard:** arrows, Page Up, Page Down and Space stay native. Home, End, Ctrl+Home and Ctrl+End jump in the file.
- **Screen readers:** `aria-controls`, `aria-valuenow` in percent and `aria-valuetext` ("43 %, 215 MB of 500 MB"). It is no tab
  stop, as a native bar is none; the keys above do the same. A reader that walks the text moves the window through the
  scrolling it causes **(unverified, NVDA and TalkBack)**.

Rejected: one tall element with a native bar. It ends at 33.5 million px, so beyond that a pixel of the bar has to stand
for many pixels of text. The browser reports a wheel step and a drag of the bar as the same `scroll` event, and they
would need different answers. That is where such viewers jump and drift.

## 4. Search

**Where:** in the core. The page sends the query and gets places in bytes; ADR-0051 has the interface, limits and access. Nothing of the file goes over
the network but what is shown. This is the way for files of any size. The text viewer is built in and ships with its
core, and its manifest asks for the version of the API that has the call, so there is no older core to cope with and no second search in the page.

- **First match.** Enter asks for one match from the place shown to the end, then from the beginning, and goes there. Next and
  previous do the same from the current match.
- **Count.** Then the page asks for the counts of the whole file. "3,214 of 10,482" is the sum of the parts before and the
  place in its part. When more than 10,000 matches lie before it in its part, only the total shows.
- **Highlighting** in the loaded text: the page asks for the places in the four views around what is seen, again when they are left, and draws them with the CSS Custom
  Highlight API, which leaves the text nodes alone. The current match is selected when the search is closed; while it is open the field has the focus.
- **Case** is ignored by default, with a "Match case" button. Regular expressions are not in the first version, but the core's search
  could take them without the risk they have in a page, for about 1 MB more of the core.
- **Progress and Stop.** "Searching, 34 %". A new query, Escape, Stop or closing the page ends the request, and with it the process.
- **Typing** searches after a pause of 200 ms in small files; in large ones Enter starts.
- **Keys.** Ctrl+F (Cmd+F on a Mac) opens the bar in the page's header, Enter and Shift+Enter are next and previous, Alt+C
  is match case, Escape closes the bar. Escape is fdash's key and the SDK listens first, so the page adds its own listener
  before `connect` and stops the event only while the bar is open. F3 stays "leave the viewer". With the focus outside of the page Ctrl+F is still the browser's.
- **Phone.** A Find button in the header (also for the mouse), a field over the full width, then previous, next, count and
  close, all finger-sized. `enterkeyhint="search"`.

## 5. Encoding, changes, selection

- **Encoding.** Up to 2 MiB as now: one invalid byte makes the whole file Windows-1252. For a large file, in this order: a BOM
  (UTF-8, UTF-16 LE or BE); else the first part with bytes over 127 decides: UTF-8 when it has more valid sequences than
  invalid bytes, else Windows-1252. Until there is one it is ASCII and either is right. When a later part decides, only the
  window is decoded again, and the place stays, as it is a byte. In a UTF-8 file invalid bytes show as U+FFFD with a note: one broken
  line in a log should not spoil the rest. UTF-16 is new for small files as well; without a BOM it is not guessed.
- **A file that changes.** Every answer has the size (`Content-Range`) and `Last-Modified`, which a page may read. Larger:
  it grew, the bar follows, and End asks for the size first, so it goes to the new end. If the bytes at the place shown differ, or it got smaller:
  the parts are dropped, a note says "The file has changed" and Retry reads the place again. The time has whole seconds only, so
  a change of the same size within one second is not seen. Nothing is asked while nothing is read.
- **Selection.** Blocks between its two ends stay in the document while the window has at most 4 MiB. Beyond that it is dropped with a note
  that names Download. Copy takes the text from the blocks, so neither line numbers nor breaks of long lines are in it.
- **Select all** in a large file selects what is loaded (owner), 130 to 450 KiB, and a bar below the text says so for as long as
  that is selected: "Only the loaded part is selected: 448 KiB of 500 MB. Download the file to get all of it."
  - _When it shows:_ when the selection covers all loaded text while the window is not the whole file. So it also comes
    after "Select all" of the browser's menu or of a phone, not only after Ctrl+A.
  - _Copy_ takes exactly the selected text, joined from the blocks. The bar then says "Copied 448 KiB, not the whole file".
  - _Moving the window:_ the selected range is fixed when it is made. Its blocks stay, blocks added by scrolling are not
    selected, and the bar and its size stay the same. For that both ends must lie in text nodes: with the ends on the container
    a block added above became selected, with text nodes it did not (measured). A jump out of the loaded text, or more than 4 MiB
    between the selection and the view, drops the selection.
  - _When it goes:_ with the selection, whether the user clears or changes it or it is dropped.
  - _Screen readers:_ the bar is a `role="status"` that is always in the page and empty until then. It is read once, when
    the text changes, not again while scrolling. That it goes is not announced.

## 6. Line numbers and "Go to line"

**A number belongs to a line of the file,** not to a row: a wrapped line has one number, at its first row.

- **Which number.** The page needs it for the first line of the window only and counts on from there in the text it has. From
  the beginning of the file it is 1. While scrolling it stays known. After a jump the page asks the core for the line at
  the first byte of the window. After "Go to line" it is known.
- **The index** is the core's (ADR-0051, 9 to 13): the number of line breaks for each 64 KiB, in memory, made at the first
  question and only as far as needed, filled by searches too. 500 MiB take one reading, 0.1 s from the cache and about 3.5 s from a disk with
  150 MB/s (computed), then each question about 10 ms.
- **Until it is known** the column is there at its width with a dot at each line, and the status line says "Counting lines, 34 %". Nothing
  is guessed, the text can be read and scrolled. When the number comes, it is one counter set on each block (4 to 23 ms), no line is built again.
- **Drawing.** Numbers are CSS counters in `::before`, so they are in no selection, copy or search of the browser, and have an empty alternative text: a
  screen reader would read a number before each line. The status line has the number of the line at the top for everybody. The column
  grows with the digits, never shrinks, and stays in place when the text scrolls sideways.
- **Go to line:** Ctrl+G or its button opens a field, also on a phone. Enter goes to the start of the line, at the top of the view and
  scrolled fully to the left. Past the end it goes to the last line and says how many there are. Progress and Stop as in a search.
- **A file that grew:** the page counts the new lines itself; the core counts on from its last step when it is asked again. A file that changed otherwise:
  the numbers go and are asked for again.

## 7. Options: "Word wrap" and "Line numbers"

**Word wrap** is on by default, as today. Off, a line is one row and the text scrolls sideways.

- Blocks and pieces stay the same; the lines only get another style. A line over 2 KiB is several rows of that length.
- _Sideways_ the browser scrolls natively; the lower bar maps pixels, as only loaded text has a width. That width is the widest line met so far
  and never shrinks while the file is open, or the text would jump when a wide line is let go.
- _The place_ at the top is a byte, so switching keeps the line at the top, in small files too. Switched back without scrolling it is the same row
  as before. A match or a line gone to is scrolled into view sideways as well.
- _The vertical bar_ needs no change: it knows bytes, not rows.

**Where they are switched:** two buttons in the viewer's header, "Wrap" and "Numbers", with `aria-pressed`, a tooltip with the key, and
finger-sized on a phone; Alt+Z and Alt+N. In two panels Tab leaves a viewer, so keys of their own are needed (docs/plugins.md). No menu: the
SDK has none, and two buttons say their state at a glance.

**Where they are kept:** as settings of the plugin (ADR-0052). A page can only read those today, so a frame call `settings.set` is new. `page.kv` could be written today, but the
plugins page would not know it and no other window would hear of it. With an event for changed settings all
open viewers, windows and devices follow at once, and the plugins page shows the same fields. The page switches at once and goes back, with a note, if saving fails.

**Word wrap is one field**, as "Line numbers" is. The owner first wanted two, for small and for large screens; the switch "Everywhere | Phone" of all settings
replaces such pairs (ADR-0053, OQ-19): the button changes the value for the kind of device it is on, and the page does not pick a field.

## 8. Following a growing file

A button "Follow" in the header; on, the view stays at the end as the file grows (owner: in real time, here once a second).

- **Asking.** While following is on and the end is in view, the page asks once a second, the next time only after the answer. It
  asks for content, not for `stat`: the range from 1 KiB before the known end to 256 KiB behind it. `stat` describes a link instead of
  its target, and logs are often reached through a link. The range follows the link, brings the size and the new text in one
  answer, and costs 1 KiB when nothing happened.
- **The last part** is decoded again from the last whole character, so a character or a line written in two halves comes out right.
- **Truncated or rotated.** The path is looked up at every request, so a new file under the old name is seen. If the answer is 416, is shorter, or the
  1 KiB differs from what was there, the viewer starts again at the end of the new file and says "The file was started
  anew". If the file is missing for a moment, it goes on asking for 10 s, then stops and says so.
- **Scrolling up** pauses: nothing is asked and the text stands still. Reaching the end again, by End or scrolling, goes on.
- **A hidden page** stops asking: `visibilitychange` tells it for the browser's tab or window, and the new field `shown` (ADR-0052) for a tab of fdash.
- **Screen readers:** new lines are not announced, or a busy log would never let them speak.
- **On Windows** lines of a program that keeps the file open were seen within 1.3 s (section 12).

## 9. Steps

Sizes with tests: S under 300 changed lines, M 300 to 1,000, L 1,000 to 2,000. They are guesses.

Done: steps 1 to 9, and of step 10 what can be measured in Chromium (section 12). Left by hand: Firefox, Safari on iOS, NVDA, TalkBack. Step 4 came with the new settings (ADR-0052, ADR-0053): "Word wrap" is one setting with the switch "Everywhere | Phone".

| Step | Track    | What                                                                                                                                                       | Needs    | Size |
| ---- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ---- |
| 1    | Core     | Worker kind `textScan`, port `TextScanner`, its limits and end, the line index, `GET /fs/text/lines`, `text.url`, `page.text().lines()`                    | ADR-0051 | L    |
| 2    | Core     | `GET /fs/text/matches`, `matches()`, files in archives                                                                                                     | 1        | M    |
| 3    | Page     | File parts (ranges, budget, abort, changed file), encoding of a part, cutting into blocks. Pure classes; large files are still read as today               |          | M    |
| 4    | Settings | `settings.set`, the event, `shown`, `page.saveSettings()`                                                                                                  | ADR-0052 | M    |
| 5    | Page     | The window for large files, its bar, Home and End, the place in bytes, selection and "select all". The first paint is the saved place, never the beginning | 3        | M    |
| 6    | Page     | Word wrap, its button and setting, the lower bar                                                                                                           | 4, 5     | M    |
| 7    | Page     | Files that change, and Follow                                                                                                                              | 4, 5     | M    |
| 8    | Page     | Line numbers and "Go to line"                                                                                                                              | 1, 4, 5  | M    |
| 9    | Page     | The search bar                                                                                                                                             | 2, 5     | M    |
| 10   | All      | By hand: Firefox, Safari on iOS, NVDA, TalkBack, memory; what that finds                                                                                   | all      | S    |

- **Side by side:** steps 1 and 2, steps 3 and 5, and step 4 touch different parts, so three people can start at once. After step 5 the steps 6 to 9 can be shared by two; all
  of them add a button to the same header, so expect small conflicts there.
- **One person:** in the order of the table. Step 5 is the first the user sees: any place at once, little memory, a true bar.
- Steps 1 and 4 both raise the plugin API to 0.6.1 and the HTTP API to 6.3.0; whoever merges second runs `pnpm api:update` again.
- Start steps 3 and 5 after `fix/viewer-flash` is merged; it touches the same files.
- `docs/plugins.md` changes with steps 1, 2, 4 and 5 (the text viewer's saved place is an example there), the topic files with each step.

**Left out:** regular expressions, whole words, marks of matches on the bar, choosing the encoding by hand, highlighting of syntax, editing.

## 10. Tests

- **Core, unit:** the index with small steps: holes filled in any order, growth, a changed file, the budget; matches across the borders of reads,
  overlapping ones, back from a place, each encoding, invalid bytes; compared by property tests with a plain search of the whole text.
- **Core, conformance** (the rules seen from outside, ADR-0048 asks for a case for each new route, event and call): lines and matches of a file written by the
  case; the same in an archive and through a link; a token that expired, of the wrong kind, of a disabled plugin or one that may not read; a closed answer ends the process;
  a fifth scan waits; a killed process gives an error and the core lives; a file that grows or changes meanwhile; a sleeping and a hanging disk (`--faults`);
  two clients hear of changed settings. The page's half is in `e2e/desktop-page-api.spec.ts`.
- **Page, unit** (suite `node`): a fake file of 5 GiB whose bytes are computed, so nothing is stored. Cuts inside characters
  and long lines; the bytes held never exceed the budget; the bar's formula and its reverse; following with a clock that is passed in. Geometry goes behind a small interface, as the simulated DOM has no layout.
- **End to end:** `writeViewerFiles` writes a file of 3 MiB of numbered lines at run time, so every line says its own number: drag to the middle, End, Home; a reload at a deep place, where the requests
  show that nothing before it was read; numbers after a jump equal the text; a wrapped line has one number; the line at the top is the same after wrap is switched, and in a second viewer both options follow; next, previous, count, Stop; Ctrl+F, Ctrl+G and Escape; the
  phone. Waits are for a line shown or a status, never for time; Follow runs on the page's clock.
- **Select all:** the warning comes with Ctrl+A and names the size; the copied text is the loaded text as shown, without numbers; after a scroll that loads
  blocks the selection and the warning are the same; both go on a click and on End; a small file selects all without a warning.
- **Memory:** for walking through a file of 2 GiB a page object answers the content URL with a computed one (`page.route`); the text in `main` stays below 512 KiB. Buffers are not part of the
  script heap Chromium reports, so their budget is proven by the unit test, and the memory of the renderer is measured by hand in step 10.
- **Existing tests** of the place use `scrollTop`, the number of characters and the status "256 KiB of". They move to the
  first line shown and to bytes, and keep what they prove.
- **Accessibility scan** with the search bar open, both options on and a large file.

## 11. Answered by the owner on 2026-12-25

"Select all" selects what is loaded and warns. "Go to line" is wanted. A growing file is followed. The core searches, not the page and not a
plugin task, and speeds up "Go to line". Line numbers count lines of the file, not rows. Word wrap can be switched. Both options are switched in the viewer itself.
ADR-0051 and ADR-0052 are accepted, a search is not in the list of jobs, and word wrap may differ on a phone (now by ADR-0053). How
settings differ between devices in general is to be thought over (OQ-19).

## 12. Measured as built, 2026-12-26

The release build of the core on the Windows workstation, with files on its SSD that the system had read before (its file cache), headless Chromium 161 at 1400 x 900 with the viewer in one of two panels, while other work ran
on the machine. Files: a log of 501 MiB with 3,540,000 lines, one JSON line of 17 MiB, and 15 MiB of UTF-16 LE with CRLF. "Blank" is a frame in which one of three points of the text area had no line, looked up in every
`requestAnimationFrame`.

| What                                                                    | Result                                                                                                                     |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| F3 until text is there, median of 5                                     | log 76 ms, one line 72 ms, UTF-16 85 ms                                                                                    |
| Thumb dragged over the whole bar in 120 moves, about 2 s                | 0 blank frames, 121 different texts; median frame 17 ms, slowest 34 ms; with line numbers 95 % within 37 ms, slowest 49 ms |
| 100 wheel steps of 1,200 px in the log; 40 of 2,500 px in the other two | 0 blank frames; slowest 18 ms, 19 ms and 31 ms                                                                             |
| End, until the number of the last line is there (first count)           | 298 ms                                                                                                                     |
| Go to line 1,000,000, 2,000,000 or 3,333,333 after that                 | 54 to 58 ms                                                                                                                |
| Enter until the count is said, median of 5, from the start of the file: |                                                                                                                            |
| the log, 3,034,286 matches; 58,227,967; one, near the end; none         | 240 ms; 803 ms; 322 ms; 151 ms                                                                                             |
| 501 MiB of Czech, 4,500,000 matches typed in capitals; none             | 491 ms; 301 ms                                                                                                             |
| 501 MiB of Greek, 3,760,000 matches typed in capitals; none             | 518 ms; 513 ms                                                                                                             |
| the last match in the one line, and in UTF-16                           | 60 ms, 131 ms                                                                                                              |
| Next, with 3,034,286 matches                                            | 16 to 19 ms                                                                                                                |
| Follow, a program that keeps the file open and writes 8 lines           | Each seen after 26 ms to 1.3 s                                                                                             |
| Private memory of the viewer's process, opened                          | 81 MB                                                                                                                      |
| The same after 10, 20 and 30 drags over the whole bar                   | 409, 446 and 452 MB; after a garbage collection 103, 108 and 99 MB, of which 16 MB are the parts of the file it keeps      |

- **Very long lines without word wrap** (measured after the review): a line of 29 MiB with Japanese and emoji, the thumb dragged over 60 % of the bar in 20 moves. With pieces of 16 KiB and 4 MiB
  read ahead the page was busy for 30 s, once 1.4 s without a break; with 2 KiB, 1 MiB and a pause after each block 4.9 s, at most 132 ms. The same line in ASCII: 860 ms of long tasks before, none now.
  The rest is shaping, and drawing: the browser draws whole rows for each tile. Pieces of 1 KiB would take a third less and break many more lines.
- **The search** was timed again after `memchr` took the place of `regex`, by a `MutationObserver` in the page. The first numbers here (0.8 s for 3 million matches) came from
  Playwright, which looks only every 500 ms in the end. Timed the same way `regex` took 554, 966, 589 and 125 ms in the log, 781 and 319 ms in Czech, 617 and 161 ms in Greek.
- **The size of `fdash-server.exe`:** 31,637,504 bytes before this work (c9314ad2), 33,052,160 with `regex`, 32,557,056 with `regex` without any of its fast ways, 31,972,864 with `memchr`.
- **Memory** has a limit, but Chromium takes its time with garbage: what each stop of a drag built stays until it collects. Script heap (3 MB) and buffers (16 MB) stay the same.
  It was measured in a browser started without Playwright, driven through its debugging port, with a collection forced by `HeapProfiler.collectGarbage`. Under Playwright the numbers were up to
  300 MB higher, as its network domain keeps the answers.
- **Not measured:** a disk without the file in the cache, a slow network, a real phone (a Pixel 7 was emulated), other browsers, screen readers.
