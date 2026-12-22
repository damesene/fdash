import { once } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { drainAtMost } from "./drain-body.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("drainAtMost", () => {
  it("reads a short rest of a body to its end", async () => {
    const body = new PassThrough();
    drainAtMost(body, 1024);
    body.end(Buffer.alloc(512));
    await once(body, "end");
    expect(body.readableEnded).toBe(true);
  });

  // A refused upload must not be read to its end whatever its size (M5-25).
  it("destroys a body that keeps coming past the limit", async () => {
    const body = new PassThrough();
    drainAtMost(body, 1024);
    for (let chunk = 0; chunk < 4; chunk += 1) body.write(Buffer.alloc(512));
    await settle();
    expect(body.destroyed).toBe(true);
    expect(body.readableEnded).toBe(false);
  });
});
