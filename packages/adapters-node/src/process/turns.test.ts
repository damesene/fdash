import { describe, expect, it } from "vitest";
import { Turns } from "./turns.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));

function setup() {
  const turns = new Turns(2);
  const begun: string[] = [];
  const ends = new Map<string, () => void>();
  const add = (name: string, uses: readonly string[]) =>
    turns.run(uses, () => {
      begun.push(name);
      return new Promise<string>((resolve) => ends.set(name, () => resolve(name)));
    });
  return { turns, begun, ends, add };
}

describe("Turns", () => {
  it("runs two tasks at a time, the others in the order they came", async () => {
    const { begun, ends, add } = setup();
    const [first] = ["a", "b", "c", "d"].map((name) => add(name, [name]));
    expect(begun).toEqual(["a", "b"]);
    ends.get("a")?.();
    expect(await first).toBe("a");
    await settle();
    expect(begun).toEqual(["a", "b", "c"]);
  });

  it("gives tasks that use a thing that hangs one turn only", async () => {
    const { begun, ends, add } = setup();
    void add("dead 1", ["dead"]);
    void add("dead 2", ["dead", "a"]);
    const healthy = [add("a", ["a"]), add("b", ["b"])];
    expect(begun).toEqual(["dead 1", "a"]);
    ends.get("a")?.();
    await healthy[0];
    await settle();
    ends.get("b")?.();
    await healthy[1];
    expect(begun).toEqual(["dead 1", "a", "b"]);
    ends.get("dead 1")?.();
    await settle();
    expect(begun).toEqual(["dead 1", "a", "b", "dead 2"]);
  });

  it("goes on after a task that failed", async () => {
    const { turns, begun, add } = setup();
    await expect(turns.run(["a"], () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    await settle();
    void add("b", ["a"]);
    expect(begun).toEqual(["b"]);
  });
});
