# M6 item 11: accessibility pass

Target: WCAG 2.2 level AA (working assumption, to be confirmed by the owner). Source: a read-only
audit of the finished UI on 2026-12-23 (keyboard, screen reader semantics, contrast in both themes,
forced colours, reduced motion, touch). Each finding is fixed in the one place it belongs, mostly
a ui-kit primitive, with a test and, where stated, a check proven to fail on a violation.

Status values: Open, Done (with the check), Later (after 0.9, listed for the next pass), Owner (an
owner decision is pending).

## Findings

| #   | Finding                                                                                                                                                                                                                                                       | Status |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | Job actions unreachable by keyboard: embedded buttons have `tabIndex -1`, job commands need a target job, opening the jobs panel (Alt+J) does not move focus.                                                                                                | Open   |
| 2   | Focus rings vanish in forced colours (`outline-none` plus a box-shadow ring) and merge into accent-filled buttons and items (primary button, preferred menu item, menu actions, drill row, form controls, sortable handle, external link).                   | Open   |
| 3   | Selection is shown by colour only (the selection colour on a row's text): needs a non-colour mark in FileRow (WCAG 1.4.1).                                                                                                                                   | Owner  |
| 4   | No visible focus in the file list on coarse input: the cursor row is drawn only on fine input.                                                                                                                                                              | Open   |
| 5   | Hidden files dimmed with `opacity-60` fail text contrast.                                                                                                                                                                                                    | Open   |
| 6   | Input borders too faint: `--fd-border` (about 1.6:1) is the border of form fields (WCAG 1.4.11 needs 3:1).                                                                                                                                                  | Open   |
| 7   | Pinch zoom blocked by `touch-pan-y` on the pager, the file list and the drawer.                                                                                                                                                                              | Open   |
| 8   | Tab and path menus not openable by keyboard (Shift+F10, ContextMenu key); the path row's more button is out of the tab order.                                                                                                                                | Open   |
| 9   | Tab never leaves the lists (Tab switches panels, Total Commander behaviour): kept, documented in the shortcuts help; the single layout's Tab checked.                                                                                                        | Open   |
| 10  | Reordering in SortableList is drag only (WCAG 2.5.7 dragging movements).                                                                                                                                                                                     | Owner  |
| 11  | A file list option's accessible description lacks the row's metadata (size, modified, "Folder, N items").                                                                                                                                                   | Open   |
| 12  | Inline rename puts a text field inside `role=option`.                                                                                                                                                                                                        | Open   |
| 13  | The New tab button sits inside `role=tablist`.                                                                                                                                                                                                               | Open   |
| 14  | Viewer focus hand-off does nothing: the frame host is never told focus entered the iframe and focus leaving the page goes nowhere.                                                                                                                          | Open   |
| 15  | Reduced motion ignored in the drawer slide, the indeterminate pulse (progress bar, job tile), sortable rows and press feedback.                                                                                                                              | Open   |
| 16  | Status line targets are small on phones, against brief 11.7 item 11 (44 px targets).                                                                                                                                                                         | Owner  |
| 17  | The pull indicator's `bg-bg` maps to no token.                                                                                                                                                                                                               | Open   |

## Later

| #   | Finding                                                                                              | Status |
| --- | ---------------------------------------------------------------------------------------------------- | ------ |
| L1  | The restart overlay is not inert and does not take focus.                                            | Open   |
| L2  | Disabled menu items are skipped by arrow keys, so a screen reader user never learns they exist.      | Later  |
| L3  | The splitter's line contrast and a single-pointer alternative to dragging its ratio.                 | Later  |
| L4  | The page title does not name the current folder.                                                     | Open   |
| L5  | The listing count announcement is not debounced while typing to filter.                              | Later  |
| L6  | Guidance for plugin page authors (`docs/plugins.md`): names, focus, contrast in their iframe.        | Later  |
| L7  | The image viewer's "1:1" button has no descriptive name.                                             | Later  |
| L8  | The PDF viewer has no text layer, so a PDF's text is not readable by a screen reader.                | Later  |

## Automated checks

Axe (`@axe-core/playwright`) runs over the main states in both themes on desktop and on the
Android profile (`e2e/desktop-a11y.spec.ts`, `e2e/mobile-a11y.spec.ts`), tags `wcag2a`, `wcag2aa`,
`wcag21a`, `wcag21aa` and `wcag22aa`, failing on any violation; rules still failing because of an
owner item are disabled with a reason naming the item.
