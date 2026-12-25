# ADR-0048: The APIs are guarded by fingerprints and by a case for every part

- **Status:** Proposed
- **Date:** 2026-12-25

## Context

Two APIs have users outside of this repository: the plugin API (`PLUGIN_API_VERSION`, ADR-0020) and the HTTP and
WebSocket API (`API_VERSION`, ADR-0015). Both have a version, and rules for when it rises. Nothing checked them: a
renamed field passed every test that was changed with it, and nobody could say which routes had a test at all.

The owner's goal: we must know when an API changes, every part of it must have a test of its behaviour, and support for
a version must be easy to drop.

## Decision

1. **A fingerprint is a committed file with the shape of an API**, readable in a diff, one per version, in one folder
   per supported line: `packages/contracts/api/plugin/0.6/0.6.0.json`, `api/http/6/6.1.0.json`. It is made from the
   sources (zod schemas as JSON Schema, the WIT, the entry of a JavaScript plugin). The TypeScript generated from the WIT is
   not in it a second time: the WIT is the judge for both languages. How the WIT is written in JavaScript is in it for a
   small fixed sample, so a change of that notation is seen too. Texts are left out.
2. **A test compares** the sources with the last released fingerprint and with the one of the current version. It says
   what changed, whether that is breaking or an addition, the version needed and the command `pnpm api:update`.
3. **Direction decides.** What others send may take more and demand nothing new; what others receive may gain fields but
   no new values. A part that an existing route or call gets (a query, a limit) is compared with nothing to send and no
   limit. For the WIT the direction follows from the functions that use a type: the parameters of a host
   function and the answers of a guest function come from the plugin, the rest from fdash. A type that goes both ways is judged in
   both, so it may gain optional fields only. An answer of a plugin's function that comes or goes breaks, as older plugins answer as before; what a function of fdash answers newly is an addition. Every type of the interface `bytes`, which is linked with types of the host, may not change at all, so `error-code` cannot grow within a line. A message from fdash to a page is judged on its own, as a page drops one it does not know. Whatever the
   comparison does not know to be safe is breaking, also a difference that none of its rules names: the two shapes are
   compared as a whole too. A test changes the committed files in many places and expects each change to be reported.
4. **"Released" is written in the file** (`released: "v0.9.0"`), set by `pnpm api:update --release <tag>`. The update
   never changes such a file, except with `--notation`, which writes it as a new zod or TypeScript would and only when no
   rule finds a change. The release refuses a tag while the current versions are not marked, so the mark cannot be
   forgotten, and it refuses one when a file that the last releases marked is gone or names another release, or a component they kept (decision 8) is gone or another build. Until then the file of a version may be rewritten, but it is still compared with the last released one.
5. **To drop a version** of the plugin API, delete its folder and its entry in `PLUGIN_API_VERSIONS`. A test fails while
   the two disagree. What exists for one version only belongs into its folder, as the component of decision 8.
6. **A complete run of the conformance suite proves the coverage.** The harness notes the routes that answered with
   success, the events a case waited for, the messages of clients, and the functions that really ran between fdash and
   the plugins of the suite. A run of all cases fails with the parts nobody used. A run of chosen cases says nothing.
   There are no exceptions: what fdash never uses does not belong into the API.
   What it proves is only this: a route answered some request with a status from 200 to 299; an event of the type came
   to a case that waited for it; a client sent a message of the type (nothing answers it); a function was called by or in
   a plugin in JavaScript and ended without an error. Components are not noted, as nothing can stand before their
   code. The WebAssembly test plugin therefore calls every function that fdash offers in one case, which compares its
   list with the WIT. Of what fdash calls in a plugin, `columns.compute` runs in no component; the built-in plugins and
   the test plugin have the rest.
7. **The page API is covered in a browser** (`e2e/desktop-page-api.spec.ts`), where its other half is. A table with an
   entry for every call and message is checked by its type, so `pnpm check` fails without a case for a new one,
   although the cases run only with the end-to-end tests.
8. **A component built for each released version is kept** beside its fingerprint (`api/plugin/0.6/0.6.0.wasm`), put there by
   `api:update --release`: the WebAssembly test plugin as it was. `plugin-versions.conformance.ts` runs those of all
   supported versions, which shows that a supported version works, not only that its shape is unchanged: the handshake, commands, tasks, plans, questions,
   logging, stored data and every function that fdash offered then. Not shown for components of older versions, as the
   test plugin does not have it or the case does not run it: mounts (`vfs`), columns, operations, renditions, and with
   them `outputs` and `source` beyond their refusal in a task. The
   component of a version without a release is the current test plugin, so nothing is committed twice. A test fails when a
   component is missing, left over or built for another version, and when the current one was not built from its sources
   as they are: `build.sh` writes the hashes of its inputs beside it (`plugin.wasm.json`), and `api:update --release` keeps no outdated one.

## Before 1.0

Decided by the owner (2026-12-25): migrations are required from 1.0 on, and nothing is migrated before. Still to
do for 1.0, in this order:

1. **Saved data of each release.** The release keeps a data folder written by that version (settings, plugin data, the
   database with jobs in every state) in the repository, one folder per version, as the fingerprints are.
2. **Migrations** (ADR-0018) start from the format of 1.0. A test opens each saved folder with the current core and
   checks that what a user had is there.
3. **A backup before a migration**, so that a failed one, or going back to the older version, loses nothing.
4. **The oldest supported version of the data** in one constant. To drop one, delete its folder and its migration, and
   raise the constant; a test compares them, as in decision 5. An older folder is refused with a message that names
   the version to go through.
5. **Built JavaScript plugins of older versions**, kept as the components are (decision 8). A plugin in JavaScript has its
   copy of the SDK and is bound to no types, so it is the smaller risk.

## Alternatives considered

- **The diff of git instead of a file.** It needs the tag of the last release, which a shallow clone does not have, and
  shows a change of sources, not of the API.
- **Git tags to know what is released.** CI clones without them, and a test would then pass silently or not work offline.
- **A general tool that compares schemas.** They compare OpenAPI or JSON Schema documents, and each covers one of the
  three sources here; the rules of ADR-0015 and ADR-0020 would be on top. None was tried. If the comparison grows
  beyond its few rules, an OpenAPI document and such a tool for the HTTP part are worth a trial.
- **Searching the tests for the names of routes.** It missed routes whose address is put together, and counted a request
  that is only refused.

## Consequences

- Every change of an API shows in the review as a change of a readable file.
- A new route, event or function needs a case in the same change, or the check fails.
- The coverage says that a part was used with success in a case, not that the case is good. That stays with the review.
- A new error code or a new value in an answer counts as breaking and raises the major version of the HTTP API, on
  purpose: a client that lists the values it knows fails on one it does not. Earlier such changes raised only the minor
  (ADR-0015 says so now). For the web app that costs a reload.
- A union whose options nothing tells apart counts as changed when their order changes. No API has a reason to do that.
- An API module that is removed changes the fingerprint, so `check:module-removal` leaves that test out.
