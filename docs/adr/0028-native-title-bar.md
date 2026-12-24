# ADR-0028: Native title bar: the header as the window's title bar

- **Status:** Accepted (owner decision, decisions-log 2026-12-21)
- **Date:** 2026-12-21

## Context

The owner wants fdash to look native as an installed desktop app, ideally on Windows: the tabs in
the title bar next to the real OS window buttons (minimise, maximise, close), as in a browser or
Windows Terminal (owner decision 2026-12-21). On the same day the header became one row: the app
menu at the logo (Upload, Settings) and the tabs, each panel's above its panel on a desktop. The
header is therefore the natural title bar.

fdash runs as a PWA today; a desktop application (Electron) is a backlog item (brief, "Backlog after
v1"). Both can give a web page the title bar area while the OS keeps drawing its own buttons.

## Decision

1. **PWA now: Window Controls Overlay.** The web app manifest asks for
   `"display_override": ["window-controls-overlay"]`; `display` stays `standalone` as the fallback
   where the overlay is not supported. With the overlay on, the browser draws only the OS window
   buttons and the page fills the title bar area.
2. **The header is the title bar.** ui-kit `TitleBar` (the header element of every layout) is as tall
   as the title bar area (`--fd-header-height`, `env(titlebar-area-height)`), sits below its top
   inset (`--fd-titlebar-top`, `env(titlebar-area-y)`), and the layouts keep its start and end
   insets free (`--fd-titlebar-start` from `env(titlebar-area-x)`, the macOS traffic lights;
   `--fd-titlebar-end` from the area's width, the Windows and Linux buttons). Without the overlay
   the `titlebar-area-*` variables are undefined, so the tokens fall back to zero insets and a
   header as tall as its content. The tokens live in `theme.css`; no component reads `env()`.
3. **Drag regions in one place.** `TitleBar` is a drag region (`app-region: drag`, with the
   `-webkit-` prefix Chromium reads); every control is `no-drag` through the ui-kit `Button`
   (which `IconButton`, the logo, tabs and New tab build on) and the tab strip's scroll area
   (`TabStrip`). The classes are `DRAG_REGION` and `NO_DRAG_REGION` in `ui-kit/src/window-region.ts`;
   no app component sets a region itself.
4. **The OS buttons are never drawn in HTML.** fdash draws no minimise, maximise or close buttons
   and no imitation of them; the OS or the browser draws them in the insets the header keeps free.
5. **Electron later** (when the desktop application is built): `BrowserWindow` with
   `titleBarStyle: "hidden"` and `titleBarOverlay` (`{ color, symbolColor, height }`), whose colours
   follow the app's theme through `win.setTitleBarOverlay()` when the theme changes (the header's
   `--fd-tabs-bg` and `--fd-fg`), and whose height is the header's. Chromium in Electron exposes the
   same `titlebar-area-*` variables and honours `app-region`, so the web UI needs no change.
   Optionally, on Windows 11, `backgroundMaterial: "mica"` gives the window the Mica material
   behind a transparent header (a theme decision; off by default).

## Alternatives considered

- **Draw the window buttons in HTML** (a frameless window with own controls): rejected by the
  owner; the buttons would not match the OS (hover, snap layouts on Windows 11, accessibility) and
  would need per-platform imitations.
- **Keep a separate title bar row above the header**: wastes a row the owner just saved and does
  not look native.
- **Only Electron, no PWA overlay**: the PWA is what users install today; the overlay costs a few
  tokens and works the same way in Electron later.

## Consequences

- The header's empty parts move the window; its controls stay clickable and scrollable.
- Every new header control must be a ui-kit control (they are `no-drag` by construction); a raw
  element with its own click handler would sit in the drag region.
- The desktop header keeps the right panel's tabs clear of the OS buttons through
  `--fd-titlebar-end`; on macOS the logo moves right of the traffic lights through
  `--fd-titlebar-start`. (Owner decision 2026-12-24: the right panel's tabs start at their panel's
  left edge; the token `--fd-tabs-offset`, which kept both offsets equal, is gone.)
- **Cannot be tested here.** Playwright cannot turn the overlay on. The end-to-end tests check that
  the tokens fall back (zero insets, no top
  inset), the drag and no-drag regions by computed style, and the manifest's `display_override`.
  The owner verifies the overlay on real Windows (install the PWA from Chrome or Edge, choose
  "Hide title bar" or let the overlay apply, check that the tabs sit next to the OS buttons, that
  dragging an empty part of the header moves the window, that double-clicking it maximises, and
  that tabs, the logo and New tab still work).
