import { spawn } from "node:child_process";
import { once } from "node:events";
import { describe, expect, it } from "vitest";

const MODULE = JSON.stringify(new URL("./parent-transport.ts", import.meta.url).href);
/** Exits with 0 when there is no link, and with 1 otherwise. */
const CODE = `const { connectToParent } = await import(${MODULE});
process.exit(connectToParent() === undefined ? 0 : 1);`;

describe("connectToParent", () => {
  it.each([
    ["without stdin", ["ignore", "pipe"] as const, 0],
    ["without stdout", ["pipe", "ignore"] as const, 0],
    ["with two pipes", ["pipe", "pipe"] as const, 1],
  ])("tells whether there is a link: %s", async (_name, [input, output], code) => {
    const args = ["--conditions=@fdash-app/source", "--input-type=module", "-e", CODE];
    const child = spawn(process.execPath, args, { stdio: [input, output, "inherit"] });
    expect(await once(child, "exit")).toEqual([code, null]);
  });
});
