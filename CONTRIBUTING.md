# Contributing to fdash

Thank you for your interest. Before you start:

1. Read `AGENTS.md`: the rules for everyone working in this repository (architecture, tests,
   style). `pnpm check` must pass before every commit, and commits follow Conventional Commits.
   A change that users notice adds a line to the changelog ([`docs/releasing.md`](docs/releasing.md#changelog)).
2. Install [Rust](https://rustup.rs) besides Node and pnpm: the core is written in Rust, and `pnpm check`,
   `pnpm dev` and the end-to-end tests build it with cargo.
3. Open an issue first for anything larger than a small fix, so the approach can be agreed.

## Licences

- fdash is licensed under the **GNU Affero General Public License v3.0 or later** (`LICENSE`).
- `packages/contracts`, `packages/plugin-sdk` and `templates/plugin` are licensed under the
  **Apache License 2.0** (their own `LICENSE` files), so plugins may use any licence, open or
  proprietary.

## Contributor License Agreement

Every contributor signs the [Contributor License Agreement](CLA.md) once, on their first pull
request: the CLA bot comments on the pull request and you sign by replying with the sentence it
gives. You keep the copyright in your work; the agreement lets the maintainer also license fdash
under other terms (section 6 of the CLA explains why). Pull requests cannot be merged until the
CLA is signed.
