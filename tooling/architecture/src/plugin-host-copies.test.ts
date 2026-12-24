import { describe, expect, it } from "vitest";
import { readSources } from "./read-sources.ts";

/**
 * The plugin host stays when the Node core and `packages/adapters-node` leave
 * (docs/progress/remove-node-core.md, step 3), so it has its own copy of the peer and of its side of the link.
 * Until then both are in use and a change belongs in both. This test goes with the originals; of the copies
 * only `link/fork/` goes with them.
 */
const HOST = "apps/plugin-host/src";
const PROCESS = "packages/adapters-node/src/process";
const COPIES: Readonly<Record<string, string>> = {
  [`${HOST}/runtime-peer.ts`]: "packages/adapters-node/src/plugins/runtime-peer.ts",
  [`${HOST}/runtime-peer.test.ts`]: "packages/adapters-node/src/plugins/runtime-peer.test.ts",
  [`${HOST}/link/message-transport.ts`]: "packages/application/src/ports/message-transport.ts",
  [`${HOST}/link/framed-transport.ts`]: `${PROCESS}/framed-transport.ts`,
  [`${HOST}/link/framed-transport.test.ts`]: `${PROCESS}/framed-transport.test.ts`,
  [`${HOST}/link/link-output.ts`]: `${PROCESS}/link-output.ts`,
  [`${HOST}/link/link-streams.ts`]: `${PROCESS}/link-streams.ts`,
  [`${HOST}/link/parent-transport.ts`]: `${PROCESS}/parent-transport.ts`,
  [`${HOST}/link/parent-transport.process.test.ts`]: `${PROCESS}/parent-transport.process.test.ts`,
  [`${HOST}/link/fork/binary-fds.ts`]: `${PROCESS}/binary-fds.ts`,
  [`${HOST}/link/fork/fork-parent-transport.ts`]: `${PROCESS}/fork-parent-transport.ts`,
  [`${HOST}/link/fork/pipe-read-stream.ts`]: `${PROCESS}/pipe-read-stream.ts`,
  [`${HOST}/link/fork/stream-transport.ts`]: `${PROCESS}/stream-transport.ts`,
};

/** Only the imports may differ: the files lie elsewhere. */
function withoutImports(source: string): string {
  return source.replaceAll(/^import [^;]*;\r?\n/gm, "").trim();
}

describe("the plugin host's copies of the Node adapters", () => {
  it.each(Object.entries(COPIES))("%s says what the original says", async (copy, original) => {
    const [ours, theirs] = await readSources([copy, original]);
    expect(withoutImports(ours?.source ?? "")).toBe(withoutImports(theirs?.source ?? "missing"));
  });
});
