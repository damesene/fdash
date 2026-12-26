import { describe, expect, it } from "vitest";
import { jsonLines } from "./json-lines.ts";

/** A body that arrives in these pieces; `cancelled` says whether its reader gave up on it. */
function bodyOf(pieces: readonly (string | Uint8Array)[], end: "close" | "stay" = "close") {
  const state = { cancelled: false };
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const piece of pieces)
        controller.enqueue(typeof piece === "string" ? encoder.encode(piece) : piece);
      if (end === "close") controller.close();
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { body, state };
}

async function all(body: ReadableStream<Uint8Array>): Promise<unknown[]> {
  const values: unknown[] = [];
  for await (const value of jsonLines(body)) values.push(value);
  return values;
}

describe("jsonLines", () => {
  it("reads the same values however the bytes are cut", async () => {
    const bytes = new TextEncoder().encode('{"a":"é\\n"}\n[1,2]\n"last"\n');
    for (let size = 1; size <= bytes.length; size += 1) {
      const pieces: Uint8Array[] = [];
      for (let from = 0; from < bytes.length; from += size) pieces.push(bytes.slice(from, from + size));
      expect(await all(bodyOf(pieces).body)).toEqual([{ a: "é\n" }, [1, 2], "last"]);
    }
  });

  it("leaves out a line that was cut off", async () => {
    expect(await all(bodyOf(["1\n", '{"cut":']).body)).toEqual([1]);
  });

  it("gives up on the answer when its reader stops early or a line is not JSON", async () => {
    const stopped = bodyOf(["1\n2\n"], "stay");
    for await (const value of jsonLines(stopped.body)) {
      expect(value).toBe(1);
      break;
    }
    expect(stopped.state.cancelled).toBe(true);
    const broken = bodyOf(["nonsense\n"], "stay");
    await expect(all(broken.body)).rejects.toThrow(SyntaxError);
    expect(broken.state.cancelled).toBe(true);
  });
});
