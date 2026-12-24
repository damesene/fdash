import { Writable } from "node:stream";
import { LINK_CLOSE, LINK_DATA, LINK_FRAME_HEADER_BYTES, LINK_MESSAGE } from "@fdash-app/contracts";
import { expect, it } from "vitest";
import { LinkOutput } from "./link-output.ts";

/** A pipe that takes one write each time the test lets it; `kinds` are those of the frames it took. */
function slowPipe() {
  const kinds: number[] = [];
  let taken: (() => void) | undefined;
  const pipe = new Writable({
    write: (chunk: Buffer, _encoding, done) => {
      if (chunk.length === LINK_FRAME_HEADER_BYTES) kinds.push(chunk.readUInt8(1));
      taken = done;
    },
  });
  const take = async (): Promise<boolean> => {
    const done = taken;
    taken = undefined;
    done?.();
    await new Promise((resolve) => setImmediate(resolve));
    return done !== undefined;
  };
  return { pipe, kinds, take };
}

it("sends a message before the frames of streams that wait", async () => {
  const { pipe, kinds, take } = slowPipe();
  const output = new LinkOutput(pipe);
  for (let n = 0; n < 6; n += 1) output.frame(LINK_DATA, 1, new Uint8Array(128 * 1024));
  output.message({ type: "shutdown" });
  while (await take());
  expect(kinds).toEqual([LINK_DATA, LINK_DATA, LINK_MESSAGE, LINK_DATA, LINK_DATA, LINK_DATA, LINK_DATA]);
});

it("drops the frames that wait when it closes, and says so", async () => {
  const { pipe, kinds, take } = slowPipe();
  const output = new LinkOutput(pipe);
  for (let n = 0; n < 6; n += 1) output.frame(LINK_DATA, 1, new Uint8Array(128 * 1024));
  output.close();
  while (await take());
  expect(kinds).toEqual([LINK_DATA, LINK_DATA, LINK_CLOSE]);
});
