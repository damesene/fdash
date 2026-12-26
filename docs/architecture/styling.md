# Styling (M4)

Part of the [architecture overview](../architecture.md).

Brief stack: Tailwind CSS v4 (`@tailwindcss/vite` in `apps/web`) and Radix primitives in the
shadcn/ui style, all in `ui-kit`.

- **Styles live in the components** as Tailwind classes in JSX, composed with `cn()` (`clsx` and
  `tailwind-merge`) and `class-variance-authority` variants. There are no per-component or global
  style files.
- **One style file**, `packages/ui-kit/src/theme.css` (exported as `@fdash-app/ui-kit/theme.css`,
  imported once by `apps/web/src/main.tsx`): the Tailwind imports and `@source` paths, the
  `coarse:`/`fine:` custom variants, the `@theme inline` mapping and, in `@layer base`, the
  `--fd-*` tokens, the density and theme switches and the html/body/#root base (exactly the
  viewport, `100dvh` with a `100vh` fallback, `overflow: hidden`, `overscroll-behavior: none`).
  No class selectors.
- **Tokens** (CSS variables, the names plugins receive in M5). Colours have two tiers:
  - the **primitive palette** `--fd-palette-*` (`white`, `black`, `gray-50` to `gray-950`,
    `blue-50` to `blue-950`, `red-200` to `red-950`; the numbers are lightness steps): the only
    colour literals (hex), used by `theme.css` alone and not mapped to utilities;
  - **semantic tokens** by role, each mapped to a utility of the same name without `--fd-`
    (`--fd-header-bg` -> `bg-header-bg`): text `--fd-fg`, `--fd-muted-fg`; lines `--fd-border`;
    controls and overlays `--fd-surface`, `--fd-hover-bg`, `--fd-backdrop`; `--fd-accent`,
    `--fd-accent-fg`, `--fd-danger`, `--fd-danger-fg`; `--fd-notice-bg`,
    `--fd-folder-icon-fill`; screen areas top to bottom `--fd-header-bg`, `--fd-tabs-bg`,
    `--fd-tab-active-bg` (= `--fd-pathbar-bg`, the active tab joins its path row),
    `--fd-tab-current-bg` (= `--fd-pathbar-active-bg`), `--fd-tab-border`,
    `--fd-tab-separator`, `--fd-tab-accent`, `--fd-pathbar-bg`,
    `--fd-pathbar-active-bg` (accent tint in the active panel), `--fd-columns-bg`,
    `--fd-columns-hover-bg`, `--fd-columns-sort-fg` (the sorted column), `--fd-list-bg`,
    `--fd-statusbar-bg` (= `--fd-header-bg`, status lines and the function-key or action bar); row
    states `--fd-selected-fg`, `--fd-selected-bg`, `--fd-cursor-bg`, `--fd-cursor-outline`,
    `--fd-cursor-outline-style`, `--fd-cursor-inactive-bg`, `--fd-cursor-inactive-outline`,
    `--fd-cursor-inactive-outline-style`, `--fd-drop-outline`.
  - **Accent tints** (owner decision 2026-12-22): `--fd-accent-tint` and `--fd-accent-tint-strong`
    are `color-mix(in oklch, var(--fd-accent) N%, ...)`, towards white in the light theme (15% and
    21%) and towards black in the dark theme (40% and 47%; a mix with the dark surface's grey
    cannot keep the tints' saturation). `--fd-notice-bg`, `--fd-folder-icon-fill`,
    `--fd-pathbar-active-bg` and `--fd-cursor-bg` are the weak tint, `--fd-selected-bg`,
    `--fd-drop-bg` and `--fd-job-progress-bg` the strong one. Changing `--fd-accent` alone
    recolours every token derived from it; a theme may still set any of them itself.
    `theme-tokens.test.ts` evaluates `color-mix()` like Chromium (`colour-mix.ts`: srgb, oklab,
    oklch with powerless hues) for its contrast checks and proves each derived token follows the
    accent.

  Type `--fd-font-sans`, `--fd-font-mono`, `--fd-font-size`; spacing unit `--fd-space`; radii
  `--fd-radius-sm|md|lg`; density `--fd-control-height`, `--fd-row-height`, `--fd-row2-height`,
  `--fd-row-icon-size`, `--fd-row-icon-hit`, `--fd-name-size`, `--fd-meta-size`, `--fd-icon-size`,
  `--fd-app-icon-size`, `--fd-bar-height`, `--fd-strip-height`, `--fd-hit-area`,
  `--fd-control-gap`. Tailwind maps them to utilities (`bg-list-bg`, `text-muted-fg`,
  `border-border`, `h-control`, `h-row`, `h-bar`, `size-app-icon`, `text-name`, `rounded-md`,
  `p-2` = 2 x `--fd-space`); its default palette is removed.

- **Row states** (Total Commander style, owner 2026-12-20): a selected details row is drawn in
  `--fd-selected-fg`, never bold and with no fill; a selected two-line (phone) row gets
  `--fd-selected-bg`. The cursor (owner 2026-12-20, like Total Commander's pale blue bar): in the
  active panel a `--fd-cursor-bg` fill (a pale accent tint, deep blue in the dark theme) with a
  solid 1 px `--fd-cursor-outline` (accent) inside the row; in the other panel a dashed
  `--fd-cursor-inactive-outline` (muted) and no fill (`--fd-cursor-inactive-bg` is transparent), so
  only one panel shows a bar. Every part of both cursors (fill, outline colour, outline style) is
  a token, so a theme changes them without touching components (`theme-tokens.test.ts` expects
  them in both themes). Text and
  `--fd-selected-fg` keep AA contrast (4.5:1) on the fill (`theme-tokens.test.ts`), so a selected
  row keeps its colour under the cursor. A plain left click moves the cursor only; it follows the panel's activity, not
  the list's focus, and is drawn with a fine pointer only. Lists draw no frame: the active panel
  shows in its cursor and its accent-tinted path row. Moving the cursor never changes the
  selection; it is cleared when the tab leaves the folder.
- **Themes**: semantic colours are `light-dark()` pairs of palette entries, so `color-scheme`
  switches them. `data-theme="light"|"dark"` overrides; without it the OS preference
  (`prefers-color-scheme`) applies. Text tokens meet WCAG AA (4.5:1) on every surface they are
  drawn on and outlines 3:1 on the list, in both themes, and neighbouring areas differ;
  `tooling/architecture/src/theme-tokens.test.ts` computes this from `theme.css`.
- **Density**: `data-input="fine"` (compact desktop: 24 px controls, 28 px rows, no hit-area
  extension) or `"coarse"` (36 px controls, 44 px hit area), and on coarse input
  `data-density="compact"` (default: 36 px rows, 48 px action bar) or `"comfortable"` (44 px rows,
  52 px bar), a setting. The hit area is an invisible centred `::after` (`HIT_AREA` in
  `ui-kit`); `--fd-control-gap` keeps it off the neighbours' visible boxes. The row sizes the
  virtualised list needs as numbers are in `ui-kit/src/density.ts`;
  `tooling/architecture/src/density-tokens.test.ts` compares them with `theme.css`.
- **Runtime values** are custom properties set inline (`style={{ "--pull": ... }}`, the list's
  `--row-top` and `--list-height`) and read by classes; inline styles set nothing else (the
  allow-list is empty).
- **Primitives** (`ui-kit`, props in, events out): `UiRoot` (sets `data-input`, `data-density`
  and `data-theme`, hosts overlay portals; `useInputDensity` and `useDensity` stay inside ui-kit), `Button` (`default`,
  `primary`, `danger`, `ghost`; sizes `md`, `sm`, `icon`, `bar`, `item`; `asChild`), `IconButton`
  (label required; tooltip on hover or a held touch), `EmbeddedButton` (an icon button inside a
  host marked `EMBEDDED_HOST`, a tab or a job tile: a fixed footprint of the icon and a small gap,
  a target `--fd-embedded-hit` tall (a finger on touch) reaching that far from the footprint's
  outer side, centred on the button and clipped by the host with `overflow: clip`, through any
  wrappers, so it never reaches past the host; the nearest clipping ancestor wins; a press never
  reaches the host; `reveal="hover"` keeps the footprint and shows it while a mouse is over the
  host; `EmbeddedMark` is a non-button icon in the same place; the only file that draws an X or
  sizes a hit area besides `hit-area.ts`, `embedded-buttons.test.ts`), `Icon` (the lucide icons
  by name),
  `AppIcon` (the app icon in the headers), `Dialog` (modal, title
  required), `Sheet` (bottom sheet), `Modal` (`Sheet` on coarse input, `Dialog` on fine); `Drawer`
  (a panel sliding in from the left over its host's content, following a finger's `drag`, the
  content inert while open; not modal to the rest of the page, owner decision 2026-12-22); all three
  draw `DialogFrame`: title on top, a scrolling body, and their `actions` prop in a bar pinned to the
  bottom (with `onSubmit` the body and the bar are one form), so no dialog can scroll its buttons
  away; Enter anywhere in them runs the bar's primary action (its submit button, else the one of
  variant `primary` or `danger`), except in a text area, on a focused button or link and with a
  modifier, and focus starts on that action when the body has no control (`dialog-primary.ts`),
  `Menu`
  (sheet on coarse, a popup at the pointer or its anchor on fine), `Splitter`, `Toolbar` with `ToolbarButton`, `ToolbarItem` and
  `ToolbarSeparator` (roving focus), form controls `Input`, `Select`, `Checkbox`, `Field`,
  `FieldGroup`, `FormError`, `ChoiceList` (choices with optional icon buttons acting on each, e.g. a bookmark's Remove from web-core's `BOOKMARK_ROW_ITEMS`; with `sort` the choices are reordered by dragging), `SortableList` (rows with a drag handle on the left, dnd-kit sortable: mouse, pen or finger on the handle only, keyboard Space or Enter, arrows, Space or Enter, Escape, with screen reader announcements; `onMove(id, toIndex)`), and `PullIndicator`. The settings have
  their own: `SettingsFrame` (the window: categories and search beside a page, or one after the other when its own width
  is under 600 px; its size comes from the screen, never from its content; it has no `actions`, as everything is saved at
  once), `SettingRow` with `SettingSection` (text, place of the reset button, control in columns of the same width in every
  row), `Switch` (applies at once, where a `Checkbox` is confirmed later), `SegmentedChoice` (radio buttons side by side)
  and `Tag` (a word after a name, filled in the accent tone, only outlined in the neutral one and in the one for attention). The app's components
  (`FileList` with `FileRow`, `ActionBar`, `FunctionKeyBar`, `TabStrip`, `PathBar`, ...) are built
  from them. Apps build their UI from these, so a change is made once.
- **Enforced** by `tooling/architecture/src/styling.test.ts` (one style file, no class selectors
  in it, inline styles only for custom properties, no hard-coded colours or pixel sizes in
  arbitrary values), `theme-tokens.test.ts` (no palette use outside `theme.css`, utilities named
  like their semantic token, literals only in the palette, contrast) an ESLint rule banning raw `<button>`, `<dialog>`, `input type=button`
  and `role="menu"` in apps/web, and the dependency-cruiser rule `radix-only-in-ui-kit`. `theme.css` imports Tailwind with its preflight.
