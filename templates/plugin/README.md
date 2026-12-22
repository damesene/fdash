# fdash plugin template

A starting point for an fdash plugin, licensed Apache-2.0 so your plugin may use any licence. The
example plugin, "Word count", shows the three kinds of plugin code:

| File                                   | What it is                                                                  |
| -------------------------------------- | --------------------------------------------------------------------------- |
| `manifest.json`                        | What the plugin contributes and needs: a command, a viewer, permissions     |
| `src/server.ts`                        | Server code: the command handler and the `count` task (`definePlugin`)      |
| `src/count-task.ts`                    | The task: reads the selected files as streams and returns a report          |
| `ui/index.html`, `src/page.ts`         | The viewer page, shown in a sandboxed iframe (`connect` from the SDK)       |
| `fdash-theme.js` (copied from the SDK) | The page's head script: fdash's theme before the first paint                |
| `src/server.test.ts`                   | The contract test: the server code in the SDK's test harness                |
| `vite.config.ts`, `vite.ui.config.ts`  | The two builds: `dist/server.js` and `dist/ui/`                             |
| `scripts/package-plugin.mjs`           | Packs the build into `<id>-<version>.fdash-plugin`, the file fdash installs |

## Start

1. Copy this folder, then in `package.json` set the SDK dependency to the version you build
   against (`"@fdash-app/plugin-sdk": "^0.5.0"`; inside the fdash repository it is `workspace:^`).
2. Choose your plugin id and rename `word-count` everywhere (manifest, command ids, `src/`).
3. `npm install`, then `npm test` (the contract test), `npm run build` and `npm run package`.
4. In fdash: the settings, "Plugins…", "Install plugin…", choose the `.fdash-plugin` file,
   confirm the permissions and restart.

The full guide (manifest reference, capabilities, tasks and plans, viewers, the harness,
versioning) is `docs/plugins.md` in the fdash repository.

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
