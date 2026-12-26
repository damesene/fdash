# ADR-0050: Described screens for plugins

- **Status:** Proposed. A direction the owner likes (2026-12-25). The trial was built on 2026-12-26 (branch
  `feat/described-screens`); the owner accepts, changes or rejects it.
- **Date:** 2026-12-25

## Context

A plugin with a screen of its own ships a web page, which fdash shows in a sandboxed iframe (ADR-0003). That works well
in the web app and in the Electron app. It has two weak sides:

- A native desktop app, which the owner expects at some time, would need an embedded browser only for these pages.
- A plugin written in Rust still needs HTML and JavaScript for its screen.

## Decision

A plugin may describe a screen as data, and fdash draws it. Web pages stay, for screens that need more than the described
elements offer. A plugin chooses per screen.

Three layers:

| Layer       | What it holds                                              | Where                                           |
| ----------- | ---------------------------------------------------------- | ----------------------------------------------- |
| Description | The elements, their properties and the messages            | The plugin API, one definition (ADR-0023)       |
| Writing     | Functions and types to build a screen, preview, test tools | The SDKs, one per language, as thin as possible |
| Drawing     | The real tables, forms and buttons                         | The user interface: the web app, a native app   |

- **The core draws nothing.** It checks the messages and passes them between the plugin and the user interface. Each user
  interface has its own drawing of the same elements.
- **Any language.** The description is plain data, so a JavaScript plugin and a WebAssembly component use the same one.
  Comfort such as a notation similar to React belongs to one SDK, never to the API.
- **Flow.** The plugin sends a description and its data, the user interface draws them, an action of the user goes to the
  plugin as a message, and the plugin answers with changes, of which only the changed parts are drawn again.
- **Fast reactions stay in fdash.** Typing, scrolling, sorting and selecting rows are handled by the user interface; the
  plugin hears the result. Long tables are not sent whole.
- **Meaning, not pixels.** A plugin says "table with these columns" or "main action". Layout, theme, density and touch
  sizes are up to fdash.
- **Preview.** Authors never write blind. One command shows the screen, draws it again after each save, and switches theme,
  screen size and sample data (empty, long, loading, failed). It uses the web app's own components. A native app would
  offer the same preview for its drawing. The preview is part of the first version, not a later addition.
- **Few elements first:** table, form, buttons, progress and messages. Each element is a promise to keep, guarded like the
  rest of the API (ADR-0048). A new element is a new version of the API, which a plugin asks for in its manifest.

## First step

After 0.9.0, a trial with one real screen of an existing plugin that has a long, editable table. It should answer:

1. Is the result good enough that the author would not go back to a web page?
2. How quick are the reactions that have to go to the plugin?
3. How much of the screen could not be described?

Only then is this decision accepted, changed or rejected. The elements and the messages are designed in the trial.

## What the trial showed

Built on 2026-12-26: the elements, the SDK for JavaScript, the drawing in the web app, a preview, test support, and shared cases for
other user interfaces ([Described screens](../architecture/described-screens.md)). Two real screens of a plugin outside this repository were
written on it by an author who had no part in the design.

1. **Good enough?** For these two screens it seems so: both work whole, on a computer and on a phone, and the author took the
   pages out of the plugin. Nobody has lived with them yet, and the owner has not seen them. What the author missed at first (groups of rows, keys as in a sheet, paste) was added
   during the trial; it is listed in [the notations compared](../architecture/described-screens-notation.md#findings-of-the-first-author).
2. **How quick?** An edit of a cell shows its result from the plugin after 33 to 62 ms (median, two runs), the details follow the cursor after
   32 ms, a filter over 10,000 rows takes 49 ms. First content comes after 58 ms, of a table with 10,000 rows after 85 ms, once the plugin runs.
   What is typed shows at once. All in one machine with a debug build of the core; over a slow connection its delay comes on top.
3. **What could not be described?** Of these screens nothing that stopped them. Left out were a picture beside facts, headings lower than
   the rows, cards of one line and columns that the user hides. Tabs, dates, charts and rows moved by dragging do not exist; viewers and editors stay pages.

Price: the interpreter has about 1,600 lines that a user interface in another language has to have again. The shared cases check it.

## Alternatives considered

- **Web pages only (today).** Nothing to build, full freedom. A native app would need an embedded browser for them.
- **Described screens only.** One way to do things, but complex screens (viewers, editors) would not fit, and every special
  wish would need a new element.
- **Drawing in the SDK.** Each plugin would carry its own copy of the elements and would need a new release after every
  change of the look, and a native app could not draw them.
- **A native interface library inside plugins.** Ties plugins to one framework and one platform, and does not work on the web.

## Consequences

- A plugin in Rust can have a screen without HTML and JavaScript.
- One change of fdash's look changes all described screens at once.
- Every user interface must draw every element, checked with shared sample screens. The drawings will differ in details,
  which an author sees only in the preview of that user interface.
- fdash has two ways to give a plugin a screen, and both have to be documented and supported.
- The brief describes plugin screens as web pages only; it changes with the owner's approval when this is accepted.
