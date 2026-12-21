# Plugin template

Starting point for new plugins: build configuration, manifest and tests. Written together with the SDK
in milestone M5. Plugin code may import `@fdash/plugin-sdk` only and no I/O built-ins.

## Menu categories

A command can name a `category` in its manifest entry (`"category": "archive"`): commands of every
plugin with the same category are listed together in one submenu of the file menu and More, and
flat as "Category › Title" on the keyboard shortcuts page (owner decision 2026-12-21). Use one of
fdash's well-known categories (`archive`, `checksum`) where it fits; they have translated titles
and icons. For your own category, declare its title and an optional SVG icon:

```json
"contributes": {
  "categories": [{ "id": "media", "title": "Media", "icon": "icons/media.svg" }],
  "commands": [{ "id": "my-plugin.play", "title": "Play", "placements": ["contextMenu"], "category": "media" }]
}
```

A well-known category ignores your declaration; if two plugins declare the same category, the first
by plugin id wins and the server logs a warning. A category nobody declares gets a title made from
its id (`my-tools` reads "My tools"), also with a warning. A category with one visible command shows
that command directly in the menu.
