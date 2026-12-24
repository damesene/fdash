# ADR-0030: Licensing: AGPL for the application, Apache 2.0 for the plugin SDK, a CLA

- **Status:** Accepted (owner decision 2026-12-21)
- **Date:** 2026-12-21

## Context

The repository is public and had no licence, so nobody could legally use, run or redistribute it.
The owner wants fdash to be open source while keeping the option to sell it (for example a paid
build in the Microsoft Store) and to license it commercially. fdash is a server application used
over the network, and it has a plugin system whose plugins may be written by anyone.

## Decision

1. The application (every package and app except those in point 2, and the built-in plugins) is
   licensed under the **GNU Affero General Public License v3.0 or later** (`LICENSE`, SPDX
   `AGPL-3.0-or-later`). Unlike the GPL, the AGPL also requires anyone who runs a modified fdash
   for others over a network to offer them its source.
2. `packages/contracts`, `packages/plugin-sdk` and `templates/plugin` are licensed under the
   **Apache License 2.0** (`Apache-2.0`, own `LICENSE` files). The SDK re-exports the contracts'
   runtime interfaces, so both must carry the permissive licence for a plugin to be free of AGPL
   obligations; plugins may then use any licence, including proprietary ones.
3. Contributors sign an **individual Contributor License Agreement** (`CLA.md`) once, checked by
   the `CLA` workflow (`contributor-assistant/github-action`, signatures in the `cla-signatures`
   branch). It grants the maintainer the right to license contributions under other terms too, so
   dual licensing or a later change of licence stays possible.
4. Every `package.json` carries its SPDX `license`; `tooling/architecture/src/licenses.test.ts`
   checks that the fields match this ADR and that the Apache-licensed packages depend on no
   AGPL-licensed workspace package.
5. All production dependencies are under licences compatible with the AGPL (MIT, ISC, BSD,
   Apache 2.0, BlueOak, 0BSD at the time of this decision).

## Alternatives considered

- **GPLv3:** leaves the service gap open: a modified fdash offered as a hosted service need not
  publish its changes.
- **MIT or Apache 2.0 for everything:** anyone may build a closed product from fdash.
- **Everything AGPL including the SDK:** plugins could count as derived works and would have to be
  AGPL as well, which keeps proprietary and paid plugins away.
- **DCO instead of a CLA:** lighter for contributors but grants no extra rights, so dual licensing
  would need every contributor's consent later.
- **Closed source:** possible only with a private repository; the owner chose open source.

## Consequences

- The licence texts and the CLA are not legal advice; the CLA text should be reviewed by a lawyer
  before relying on it for commercial licensing.
- The name "fdash" and its logo are not covered by the code licences; protecting them is a
  separate (trademark) decision.
- The web UI should link to the source code (AGPL section 13 obliges those who modify it; a link
  makes compliance easy for them): M6 item.
- Built-in plugins are AGPL; a plugin author who wants a permissive starting point uses
  `templates/plugin`.

## Amendment (2026-12-24): the crates of the core

What ships contains the core in Rust instead of the one on Node. Point 5 holds for its crates too: `rust/deny.toml` lists the
licences they may have, and the job `Rust` in CI fails for any other. The licences are Apache-2.0 (also with the LLVM exception),
BSD-3-Clause, ISC, MIT, Unicode-3.0, Zlib and, for the root certificates only, CDLA-Permissive-2.0. Their texts ship as
`THIRD-PARTY-LICENSES-RUST.md`; `THIRD-PARTY-LICENSES.md` lists only the npm packages of the plugin host and of the desktop
app's main process. The staging fails without either file.
