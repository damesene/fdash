import { describe, expect, it } from "vitest";
import { FakeClock } from "../testing/fake-clock.ts";
import { IdempotencyCache } from "./idempotency-cache.ts";

function setup() {
  const clock = new FakeClock();
  const cache = new IdempotencyCache<string>({ clock, ttlMs: 1000, maxEntries: 2 });
  let runs = 0;
  const work = async () => `result ${++runs}`;
  return { clock, cache, work, runs: () => runs };
}

describe("IdempotencyCache", () => {
  it("returns the original outcome for a repeated key and request", async () => {
    const { cache, work, runs } = setup();
    expect(await cache.run("u1 POST /x", "k1", "body", work)).toEqual({ ok: true, value: "result 1" });
    expect(await cache.run("u1 POST /x", "k1", "body", work)).toEqual({ ok: true, value: "result 1" });
    expect(runs()).toBe(1);
  });

  it("shares a running request with its concurrent repeat", async () => {
    const { cache, work, runs } = setup();
    const [first, second] = await Promise.all([
      cache.run("s", "k", "f", work),
      cache.run("s", "k", "f", work),
    ]);
    expect(first).toEqual(second);
    expect(runs()).toBe(1);
  });

  it("refuses a reused key with a different request", async () => {
    const { cache, work } = setup();
    await cache.run("s", "k", "f1", work);
    const reused = await cache.run("s", "k", "f2", work);
    expect(!reused.ok && reused.error.code).toBe("CONFLICT");
  });

  it("keeps scopes apart, forgets keys after the lifetime and bounds its size", async () => {
    const { clock, cache, work, runs } = setup();
    await cache.run("user-a", "k", "f", work);
    await cache.run("user-b", "k", "f", work);
    expect(runs()).toBe(2);
    await cache.run("user-c", "k", "f", work);
    expect(cache.size).toBe(2);
    clock.advance(1000);
    await cache.run("user-a", "k", "f", work);
    expect(runs()).toBe(4);
    expect(cache.size).toBe(1);
  });

  it("does not remember a request that threw", async () => {
    const { cache } = setup();
    await expect(cache.run("s", "k", "f", () => Promise.reject(new Error("bug")))).rejects.toThrow("bug");
    expect(await cache.run("s", "k", "f", async () => "ok")).toEqual({ ok: true, value: "ok" });
  });
});
