# Test vectors

One JSON list per line: a schema or function, its input, and what the TypeScript code answered. Tests of the Rust crates
replay them.

**Generated** from `packages/contracts` by `pnpm gen:rust-contracts`: `contracts/`, `contract-functions.jsonl`,
`json.jsonl` and `shared-values.jsonl`. `pnpm check` fails while they are stale. Change the contract, never the file.

**Fixed**, listed with checksums in `fixed.sha256`: `domain/`, `name-filter.json` and
`../crates/adapters/tests/server/node_state.snap`. They say what the Node core answered, before it left the repository
(`docs/progress/remove-node-core.md`). Nothing can make them again, and they are never made from the Rust core: that would
test the code against itself.

## Where the fixed files come from

- `domain/`: `packages/domain` at commit `f62fd08c` of the branch `backup/dev-before-final-squash` ("test: take the lists and limits the domain shares from the
  contracts"), by `tooling/rust-codegen/src/vectors/domain/` of that commit with `pnpm gen:rust-contracts`. Each function has 96
  random inputs or a multiple of it (`many` in the `*-calls.ts` files), and chosen ones at the edges of its rules
  (`edge-calls.ts`). The seed of the random ones is the first argument of `many`, for example `"validate"`, so that
  commit makes the same files on every machine.
- `name-filter.json`: `packages/domain/src/name-filter.vectors.ts` at the same commit. It is the specification of the name
  filter for the core and for the filter module of `web-core`, whose copy is compared with it
  (`tooling/architecture/src/name-filter-vectors.test.ts`).
- `node_state.snap`: what `packages/adapters-node/src/stored-state.test.ts` stored at the same commit.

## When a rule changes on purpose

1. Give the new rule an example test (`rust/crates/domain/tests/examples/`).
2. Remove exactly the lines that contradict it. Do not edit their answers. In `name-filter.json` a changed or new line is
   right, because people write that list; change the copy in `web-core` with it. A changed stored format replaces
   `node_state.snap` as a whole.
3. In this folder run `sha256sum -b <file>` and put the new checksum in `fixed.sha256`.
4. Name the rule, and how many lines went, in the commit message.
