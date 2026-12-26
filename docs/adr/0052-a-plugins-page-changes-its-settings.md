# ADR-0052: A plugin's page changes the settings of its plugin

- **Status:** Accepted (owner, 2026-12-25)
- **Date:** 2026-12-25

## Context

The text viewer gets the options "Word wrap" and "Line numbers". The owner wants them in the viewer itself first of all, and
kept. A page can read its plugin's settings (`settings.get`, `context.changed`) but not write them: only the plugins page does, with
`PATCH /plugins/:id/settings`. That needs the revision (ADR-0019). Another window or device does not hear of it: no event tells
that settings of a plugin changed. A page can write its plugin's store (`page.kv`, ADR-0046), also without any event.

## Decision

1. **The settings are the one place.** The viewer's options are fields of `contributes.settings`, so the plugins page shows them too.
2. **Frame call** `settings.set { values } -> values`, capability `frame.settings.set`, in the SDK `page.saveSettings(values)`. It takes only
   declared fields that are not secret, and answers all values as `settings.get` does. The app sends the `PATCH` with the revision it knows and, when
   that is old, reads again and tries once more: the page names only the fields it changes, so nothing else is lost.
3. **Event** `plugin.settings.changed { pluginId, revision }` on the WebSocket, for every change, from whichever side. The app reads the
   settings of that plugin again and tells its pages with `context.changed`, as it does today for a change in its own window. Windows of their own have
   the same connection.
4. **Versions:** additions to the plugin API 0.6.1 and the HTTP API 6.3.0.
5. **`shown`**, an optional field of `init` and `context.changed`: whether the page is on screen. A page behind another tab cannot
   find out by itself (measured: `visibilityState` stays `visible`), and one that asks for changes each second should stop then.

## Alternatives considered

- **`page.kv`.** It needs no change, but the plugins page would not show the options, or show a second copy that disagrees. Other windows would not
  hear of a change.
- **The page's saved state** (`state.save`). It belongs to one tab and one file.
- **A device setting.** The page has no storage of its own, and the plugins page would again be a second place.

## Consequences

- A change goes to the values of the device the page is on: those for the phone on a phone, else those of Everywhere (ADR-0053). A plugin needs no
  second field for small screens.
- A page can change what its own plugin's server code reads. Both are the same plugin, and secrets stay out of reach.
- Changing settings needs the right to manage the plugin. In v1 the owner has it; when users have rights, a viewer has to cope with a refusal.
