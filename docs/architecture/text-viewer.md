# The text viewer

`plugins/text-viewer`, a page only (no server entry). It shows a text file of any size with little memory. The design and what was
measured for it: [plan](../progress/large-text-viewer-plan.md).

- **Two ways, one code.** A file of at most 2 MiB and 20,000 lines is loaded whole and the browser scrolls it with its own bar. Of
  a larger one only a **window** is loaded: the text around what is seen, positions counted in bytes. A small file is a window that
  holds everything and drops nothing.
- **Reading** (`file-bytes.ts`): parts of 256 KiB through the SDK's `fileAccess` (`http-ranges.ts`), at most 16 MiB kept, the least recently used go first.
  Each answer has the size and the time of the file: it grew, or it is another one (`FileReplaced`).
- **Encoding** (`text-encoding.ts`): a mark (UTF-8, UTF-16), else all of a small file decides, else the first part of a large one with bytes over 127. It also
  maps bytes to characters and back, broken bytes included.
- **Blocks** (`text-file.ts`, `text-lines.ts`): at most 64 KiB and 1,000 lines, cut from any byte on, forwards or backwards. A line over 2 KiB is
  shown in pieces, a break that is not in the file: without word wrap the browser lays out and draws whole rows, slowly for Chinese, Japanese and emoji.
- **What is loaded** (`text-window.ts`): 8,000 px of text on both sides of what is seen, but only one screen from 1 MiB on, block by block with a pause for the user's input. A jump reads all that will be seen first, then
  replaces the text in one step, so no empty page is painted in between. While the bar is dragged one jump follows another and what was passed is left out.
  A place behind the end known so far (a match in what was added) asks for the size first, and no jump loads more than the limit.
  It knows the page only through `TextView`, so its tests need no layout.
- **The page's half** (`text-view.ts`): one element for each line, which byte is at a height and where a byte is. When blocks come or go above, it
  corrects the scroll position by what an element that stays has moved (`overflow-anchor: none`), alike in all browsers. A change of width keeps the row at the top.
- **The bar** (`text-bar.ts`): `role="scrollbar"`, position = bytes above the view / bytes outside of it, exactly 0 and 1 at the ends. Dragged to `f` it shows byte
  `f * size` at `f` of the view's height, the same formula backwards. The thumb follows the pointer while it is held, else the text.
- **Across** (`text-bars.ts`): without word wrap the browser scrolls the lines sideways and a second bar stands for the width of what is loaded. That width never shrinks while
  the file is open, or the text would jump when a wide line is let go.
- **Options** (`view-options.ts`): "Word wrap" and "Line numbers" are settings of the plugin that buttons in the viewer switch (`page.saveSettings`, ADR-0052): at once, back with a note
  when it cannot be saved. All open viewers follow. The options are known before the first paint. The row at the top stays, as its place is a byte.
- **A file that changes.** One that grew goes on, its last line drawn again when it went on. Any answer that does not fit what is known (shorter, or other bytes at a place
  that is compared) drops everything: "The file has changed." with Retry, which reads the same place. Another time with the same bytes is no change, but what is kept is read again.
- **Follow** (`follow.ts`, a button, Alt+O): while the end is in view and the page can be seen, it asks once a second for the bytes from 1 KiB before the known end on, and stays at
  the end. "In view" means the end last shown, not the newest one, as a file may grow faster than it is shown. Scrolled up it pauses and asks nothing. A new file under the old name is shown from its end with a note; one that is missing is asked for ten times.
- **Line numbers** (`line-numbers.ts`): one for each line of the file, not for each row. The page counts on from a block whose first line it knows: the first of the
  file, or the answer of fdash (`page.text().lines`, [text-scans.md](text-scans.md)), which it asks when the reader stays at a place for 150 ms. Until then the column has dots and the
  header says how far counting is. `line-column.ts` draws them as CSS counters, so they are in no selection and no copy, and a screen reader does not read them; the header says the number of the line at the top.
- **Go to line** (`go-to-line.ts`, Ctrl+G) in a row under the header (`tool-panel.ts`). Escape closes the row and not the viewer: its listener is there before the SDK's. For the same reason Tab in the row goes through its controls, while
  Tab in the text switches panels. A sandboxed page
  may not submit a form, so the field listens for Enter.
- **Find** (`search-tool.ts`, Ctrl+F): fdash searches (`page.text().matches` and `countMatches`), for small files too. `text-search.ts` asks for one match from the place shown on, around the ends of the file, then for
  the counts of all parts of the file, once for a query; the number of the current match is the sum of the parts before and its place in its own. `found-marks.ts` marks the matches near the view as CSS custom highlights,
  asked for four views around what is seen, 10,000 at a time, so the text itself is not touched. `search-bar.ts`: a small file is searched 200 ms after the last letter, a large one on Enter. Closing it ends what is going on and selects the match.
- **Selection** (`text-selection.ts`): "Select all" takes what is loaded and a note under the text (`role="status"`) says so, with the sizes. Selected blocks stay loaded up to 4 MiB.
  Copy takes the text of the file, without the breaks of long lines.
- **The place** saved for a reload (`page.saveState`) is the byte at the top. The first paint is there, never at the beginning.
