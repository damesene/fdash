# ADR-0057: A listing is streamed in parts

- **Status:** Accepted (owner, 2026-12-26). Plan and measurements: [listing-in-parts-plan.md](../progress/listing-in-parts-plan.md).
- **Date:** 2026-12-26

## Context

`GET /fs/list` answers a local folder as one JSON text whatever its size: 19.8 MB for 100,000 entries. The core
peaks at 108 MB for it, the native app at about 117 MB while it reads it, and the web app parses, copies and checks it
as a whole. The owner wants large folders to cost less memory and time in the web, Electron and native apps. Sorting,
filter, marks and the cursor work on all entries, in web-core now and in one Rust crate later (ADR-0054).

## Decision

1. A new stream route `GET /fs/list/parts` answers JSON lines: a start with the folder's path, parts of a few thousand
   entries as columns (names, kinds, sizes, times; rare fields only where they exist), and an `end` or an `error`.
2. The core reads the names once, in the order it has today, and looks the items up part by part. The ports for listing
   give parts; the JSON route joins them and stays for plugins and small callers.
3. The client keeps all entries and shows them when the last part is there. There is one way for folders of every size.
4. Rows are formatted when they are drawn, never for the whole folder.
5. The HTTP transport compresses JSON and JSON lines. The desktop link does not.
6. The `end` carries a tag of the content. A client that sends it back with `known` gets `same` instead of the parts when
   nothing changed.
7. The scrollbar stands for the real size of the folder: its length and place follow the number of rows and the row
   height, in folders of any size (owner's condition).
8. The route is an addition after HTTP 6.3.0.

## Alternatives considered

- **Only cheaper drawing in the web app.** Taken as the first step. Alone it brings 225 MB to 189 and does nothing for the
  core and the native app.
- **The `limit` and `cursor` of the present route.** Without state the core reads all names again for each page: 754 to
  1,309 ms instead of 300 for 100,000 entries.
- **Pages, sorted and filtered by the core, with a window of rows in the client.** Least memory in the page, but the core
  has to keep each open listing, needs the collation of every language, and marks, ranges, jobs, cursor and filter
  become requests. All of that would be written in web-core and again in the Rust app logic.
- **Pages only for large folders.** Both ways of doing everything, with both sets of tests.
- **A binary format.** Not measured. The compact lines parse in 13 ms, so little is left to gain, and JSON keeps the
  shared contracts and checks.

## Consequences

- In a trial with 100,000 files the first rows came after 0.6 s instead of 2.2 s, the page took 154 MB instead of 225 and
  the core peaked at 14 MB instead of 108.
- The client's memory still grows with the folder, by about 0.3 kB of heap for each entry.
- The listing ports get a second way, with a default for every provider, and two routes must give the same entries; a test compares them.
- Turning a part into rows is written in TypeScript and in Rust until the web app takes the Rust app logic.
- A later window of rows for folders of a million files remains possible.
