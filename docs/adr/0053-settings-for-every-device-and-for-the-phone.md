# ADR-0053: Settings have one value for every device and may have another for the phone

- **Status:** Accepted (owner, 2026-12-26)
- **Date:** 2026-12-26

## Context

Settings are in three places: the user's on the server, "This device" in the browser, and each plugin's on the server. What is in the
browser is lost with its data and is set again in each new browser. Where a phone needs another value, a plugin declares two fields, as the
image viewer does. The owner wants one switch, "Everywhere | Phone", for all settings, without exceptions the user has to know, without
device ids and without profiles to manage (2026-12-25, OQ-19).

## Decision

1. **Two sets.** A document of settings holds `values` (Everywhere) and `sets.phone`, which has only what differs. The value that holds on a phone is
   the one in `sets.phone`, else the one in `values`, else the default. A set has a name, so more can come; today `phone` is the only one.
2. **Every setting can differ.** What cannot is not a setting and does not stand under the switch: secrets, plugins being on or off,
   versions, roots. A field with `secret` stays in `values` alone, and the core refuses it in a set. A field that becomes
   `secret` later may have a value in a set already: it does not count, and the next change drops it.
3. **Records differ by entry.** A shortcut of one command or the viewer of one extension may differ alone. Any other value, a list too, is replaced as a whole.
4. **Writing.** A change names the set (`?set=phone`; none is Everywhere) and `null` puts a field back: to Everywhere in a set, to the default
   otherwise. A value for the phone that equals the one of Everywhere is not stored, so "changed" means different when it was set and pressing a button twice leaves nothing
   behind. One stored earlier stays when Everywhere later becomes equal. The revision (ADR-0019) counts for the whole document.
5. **What a phone is.** A device whose main pointer is a finger (`pointer: coarse`) and whose screen, not window, is less than 600 CSS px on its shorter
   side. One function in web-core decides; the app hands the answer to pages. So a tablet, a notebook with a touch screen (as few pixels as it may have when it is
   enlarged) and half a window on a computer are computers, turning the phone changes
   nothing, and a foldable changes when it is unfolded. The settings "Panels" and "Controls for" do not take part, as they may differ themselves.
6. **Who asks.** The app sends `x-fdash-device: phone` with its calls; without it, or with a name the core does not know, Everywhere holds. A malformed name is a
   `VALIDATION_ERROR`. The desktop app's channel carries the same as an optional field `device` of a call. The WebSocket needs nothing: no message of a client runs plugin
   code, and events only say that something changed. The header is a hint about which value fits, never a right.
7. **Plugins on the server.** `settings.get` answers the values for the device whose request made the call. The core knows it by the id of the call,
   so the WIT, the link of plugin hosts, the WebAssembly host and the worker protocol keep their form. A job keeps the kind of device that started it in its stored task. The cache of plugin columns has the kind in its key.
   Work shared by all devices (renditions, mounted archives) and work nobody asked for use Everywhere.
8. **Pages of plugins.** `settings.get`, `init` and `context.changed` have the values for this device; `settings.set` (ADR-0052) writes to its set: Phone on a
   phone, Everywhere on a computer. New is `device` in `init` and `context.changed`, a text: `phone`, anything else is to be treated as a computer. The image viewer has one
   field `imageSize`, and its "Auto" limits the size on a phone and no longer in a small panel.
9. **The browser's settings move to the server**: layout, input, density, mouse, right button, start of swiped tabs, drop on touch and those of modules. The
   position of the splitter and the last choice of the drop menu are the state of a window, no settings, and stay in the browser. So does a copy of the settings,
   for the first paint before the core answers; it replaces `fdash.theme`.
10. **Declarations.** The value of an app setting (type, choices, default) is declared in contracts, a module's in its folder there, as for ADR-0032. The core gets
    checks and defaults generated and keeps the values without knowing them. Where it stands and what it is called is data in web-core.
11. **Versions.** Additions only: HTTP API 6.3.0 (header, `set`, `sets` in answers, new fields of the settings, `GET /plugins/settings`, the event of ADR-0052) and
    plugin API 0.6.1 (`settings.set`, `device`, `shown`). `newTabLocation`, which nothing reads, stays in the API until 7.0.0 and is not shown.

## What happens to stored settings

- `users/<id>/settings.json` (version 3 to 4) and `plugin-data/<id>/settings.json` (2 to 3) are migrated: all values become those of Everywhere. Of a user's settings
  those equal to the default are left out, as version 3 stored every value whether chosen or not; a plugin's had only chosen ones. An older fdash cannot read them afterwards.
- `fdash.deviceSettings` of a browser is taken over once: what differs from the default and has no value on the server yet goes to the set of that device.
  The first browser wins. The key stays for the state of the windows (the splitter, the last choice of the drop menu); its settings are removed. A mark
  of its own (`fdash.settingsTakenOver`) says that it is done, as a tab that still runs an older fdash may write its settings there again. This code goes before 1.0.
- The two sizes of the image viewer are lost if they were changed; the core has no rename of a plugin's fields. The changelog says so.

## Alternatives considered

- **Overrides per device with an id** or **named profiles** (OQ-19 D, E): two computers could differ, but devices or profiles need a list to manage and deleted browser data make a new device. Two computers cannot differ now.
- **A mark on fields that may differ** (OQ-19 F): an exception the user has to understand.
- **A default of its own for the phone in a manifest:** "same as Everywhere until you change it" would no longer be true.
- **The kind of device in the WIT's `caller`:** no plugin needs it, and it would be an addition to keep.
- **The browser sends the values with each call:** the core could not trust or check them, and jobs would store copies.

## Consequences

- A change on a computer reaches the phone too, unless the phone has its own value. That is the meaning of "Everywhere".
- Nobody can set a value for computers only. A set `computer` would be the way, if it is ever missed.
- A plugin that keeps its settings in memory between calls gives one device the values of another; `docs/plugins.md` says to read them in each call.
