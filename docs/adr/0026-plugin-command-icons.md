# ADR-0026: Plugin command icons and the plugin badge

- **Status:** Accepted (owner decision 2026-12-21, decisions-log 2026-12-21; as-built details decided under owner delegation, 2026-12-22)
- **Date:** 2026-12-21

## Context

Every action has an icon and a title (owner decision 2026-12-20); plugin commands so far all drew
one generic icon. The owner asked (2026-12-21) that plugin commands can register their own icon and
that every plugin command carries a small puzzle badge, so it is clear it comes from a plugin. The
manifest already names SVG files for file types (OQ-7, `pluginFile("svg")`), to be shown "as an
image or a CSS mask, never inline". There is no asset route for plugin files yet (M5 L5), and no
SVG sanitiser.

## Decision

1. **Manifest.** A command (and each of its variants, ADR-0025) may name `icon`: an SVG file in the
   plugin folder (relative path, no `..`, `.svg`).
2. **Sanitising at load.** The discovery adapter reads each icon (at most 8 KiB) and accepts it only
   when it is a static drawing (`adapters-node/src/plugins/svg-icon.ts`): elements `svg`, `g`,
   `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon`; presentation attributes
   only (no `style`, no `href`, no event attributes); values from a safe character set without
   `url(...)`; no text, entities, DOCTYPE, CDATA or processing instructions (an XML declaration
   and comments are dropped). The markup is rebuilt from what was read. A missing or refused icon
   makes the plugin `failed` with the command, the file and the reason.
3. **Transport.** `GET /plugins` carries the sanitised markup per command (`iconSvg`, at most
   8192 characters) and per variant, so the UI needs no extra request.
4. **Drawing.** ui-kit `Glyph` is the one primitive that draws a command icon wherever one shows
   (menu items, the action bar, the phone header, the function-key bar and desktop header through
   `LeadingIcon`, the action bar page): an icon by name, or a plugin's SVG as a CSS mask (a
   `data:` URL in a custom property, filled with the current text colour; never inserted as
   markup), plus, for a plugin's command, a puzzle badge (lucide `Puzzle`) in the bottom right
   corner, sized by `--fd-icon-badge-size` and coloured by `--fd-plugin-badge-bg` and
   `--fd-plugin-badge-fg`, `aria-hidden`. The command's title stays its accessible name. web-core
   says per command whether it comes from a plugin (`fromPlugin`) and which icon it has
   (`commandLook`).
5. **Default.** A plugin command without an icon draws the generic plugin command icon (lucide
   `Blocks`; `Puzzle` is now the badge) with the badge.
6. **Built-in plugins** ship their own icons: zip (a box with an arrow out for "Unpack here", a
   folder with an arrow in for "Unpack to folder", a box with an arrow in for "Pack into zip"),
   Checksum (a hash sign).

## Alternatives considered

- **Serve icons through a plugin asset route and draw them as images.** The route belongs to M5 L5
  (plugin pages); an `<img>` cannot take the theme's text colour.
- **Inline the SVG markup in the DOM.** Against OQ-7 and a larger attack surface; the mask needs no
  trust in the markup beyond what an image would.
- **Strip unknown parts instead of refusing.** Silent changes hide mistakes from plugin authors;
  refusing tells them at load time.

## Consequences

- Icons cost one file read per command at startup and travel with `GET /plugins`.
- The sanitiser is the gate for every plugin-provided SVG; file type icons (OQ-7) can reuse it.
- An icon a plugin author gets wrong fails the whole plugin, with a clear reason.
