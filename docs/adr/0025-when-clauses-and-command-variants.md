# ADR-0025: When clauses and command variants

- **Status:** Accepted (owner decision 2026-12-21, decisions-log 2026-12-21; as-built details decided under owner delegation, 2026-12-22)
- **Date:** 2026-12-21

## Context

Plugin commands declare a `when` clause in their manifest (brief 8.2 and 8.6), but until now the
clause was not evaluated: the zip plugin's "Unpack here" showed on a text file, in every menu. The
brief asks for "a tiny safe expression language over context keys" with a parser and evaluator in
`web-core` (brief 8.6, the web-core folder layout in section 11, 15.2), and for the platform
capability keys a desktop host will set (brief 14). Two needs reach past the web:

- the core must refuse a manifest whose clause does not parse when it loads the plugin (fail loudly
  at boundaries), so the parser is needed on the server too;
- the owner asked (2026-12-21) that a command can change its title and icon by state ("Show hidden
  files" or "Hide hidden files"), built-in and plugin commands alike, with one mechanism.

`web-core` may import only `contracts`; `application` may import only `domain`; the server cannot
import `web-core`. The parser therefore cannot live in `web-core` alone.

## Decision

1. **The language** lives in `@fdash-app/contracts` (`src/when/`), pure TypeScript without zod: it
   defines the format of a manifest field, like the key chord notation next to it.
   - Grammar: context keys (identifiers), `'...'` or `"..."` strings (escapes `\\`, `\'`, `\"`),
     numbers, `true`, `false`, `== != < <= > >=`, `&& || !`, parentheses, and `x in [literals]`.
     Precedence from loose to tight: `||`, `&&`, `!`, comparisons; comparisons do not chain. At
     most 1000 characters and 32 nested levels. Parse errors carry a message and a 0-based
     position.
   - Semantics: total, never throws. Truthiness: `true`, a non-zero number, a non-empty string or
     list. `==` and `!=` compare values of one type (lists element by element); different types are
     unequal. Any comparison with an unknown key (`undefined`) is false, `!=` included, so an
     unknown key never shows a command by accident. `<`-style comparisons need two numbers or two
     strings. `x in [...]`: a single value is in the list; a list value is non-empty and every
     element is in the list (`targetExtensions in ['.zip']`: every target is a zip).
   - Key names and types: `WHEN_CONTEXT_KEYS` (append only): `selectionCount`, `targetCount`,
     `targetKinds` (`selectionKinds`, the brief's name), `allFiles`, `allFolders`,
     `targetExtensions` (`fileExtensions`, the brief's name; lower case with the dot, last part
     only, `""` for a target without one, folders included), `hasListing` (ADR-0038), `inFolder`, `inMount`,
     `rootWritable`, `folderWritable`, `showHidden`, `sortKey`, `sortDescending`, `viewMode`,
     `tabLocked`, `selectionMode`, `layout`, `input` (`pointer`, the brief's name), `host`,
     `canOpenWithSystem`, `canRevealInOs`, `canDragOut`, `canUseSystemTrash`. Targets follow the
     "marked, else the cursor row" rule (`targetRows`), never the parent row or a root.
2. **Values** are decided in `web-core` (`commands/when-context.ts`, `whenContext` and
   `whenLookup`) from the model the commands see, so the brief's "evaluator in web-core" holds
   for everything that knows the state.
3. **Loading.** The discovery adapter (`adapters-node`, `manifestFromJson`) parses every clause of
   a manifest (commands and their variants); a syntax error makes the plugin `failed` with
   `contributes.commands.<n>.when: when '<clause>': <message> at position <p>`. Keys this fdash
   does not know are logged once per plugin as a warning and evaluate to `undefined`.
4. **Visibility.** A plugin command is enabled only while its clause holds; menus (the file
   context menu and More) list a plugin command only while it is enabled, so a command whose
   clause is false is hidden, not shown disabled; the palette lists enabled commands only; the
   registry refuses to run a disabled command, so its key does nothing. Built-in commands keep
   their behaviour (listed, disabled where they cannot run).
5. **Variants.** A command (built-in in `web-core`, a plugin's in its manifest) may list
   `variants: [{ when, title?, icon? }]`; the first whose clause holds replaces the title and icon,
   else the command's own apply. One resolver, `commandLook(command, id, lookup)`, feeds menus,
   More, the action bar, the header, the function-key bar and accessible names; lists of every
   command (the keyboard shortcuts page, the action bar page) use the command's own look. Id and
   keys never change. Built-in variants: `view.toggleHidden` ("Hide hidden files", eye-off while
   shown) and `tab.toggleLock` ("Lock tab" or "Unlock tab", which replaces a special case in the
   app shell). `jobs.togglePin` keeps its fixed title: no job state is among the context keys yet
   (owner decision, decisions-log 2026-12-21).

## Alternatives considered

- **Parser in `web-core` only, as the brief's folder layout says, with no load-time check.** A
  broken clause would hide the command silently; the brief's rule to fail loudly at boundaries
  would not hold for this field.
- **Parser in `web-core` and a copy on the server.** Two parsers drift.
- **Parser in `domain`, checked in `checkManifest`.** `web-core` cannot import `domain`.
- **A zod refinement on the manifest schema.** Refinements do not convert to JSON Schema
  (`json-schema.test.ts`).
- **Structured target declarations (`targets: { extensions: [".zip"] }`) instead of strings.**
  Cleaner for file types, but the brief already names `when`; the `in` operator covers the case
  and a structured form can be added later without breaking manifests.
- **Showing commands with a false clause disabled.** The owner asked for commands only where they
  make sense; a disabled "Unpack" on every text file is the complaint.

## Consequences

- The brief's web-core folder line ("when-clause parser and evaluator") is met for evaluation;
  parsing moves to `contracts`. Brief 8.6, 11.1 and 15.2 name the module (2026-12-22).
- Plugin authors get errors with positions at load time; `docs/plugins.md` (M5 L7) documents the
  language from this ADR.
- New context keys are appended to `WHEN_CONTEXT_KEYS` and computed in `whenContext`; the types
  keep both lists equal at compile time.
- Plugin commands without a clause still show in every folder.
