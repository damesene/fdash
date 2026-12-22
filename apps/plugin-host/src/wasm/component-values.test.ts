import { describe, expect, it } from "vitest";
import { ComponentValueError, fromComponent, toComponent } from "./component-values.ts";

const ENTRY = { ref: "Entry" } as const;
const ACTION = { ref: "Action" } as const;

describe("component values (ADR-0037)", () => {
  it("turn 64-bit integers into bigint, enums and tags into kebab-case, absent options into undefined", () => {
    const wire = { name: { tag: "text", val: "a.txt" }, kind: "file", size: 5 };
    const inside = toComponent(ENTRY, wire);
    expect(inside).toEqual({
      name: { tag: "text", val: "a.txt" },
      kind: "file",
      size: 5n,
      mtimeMs: undefined,
      childCount: undefined,
    });
    expect(fromComponent(ENTRY, inside, "value")).toEqual(wire);
    expect(toComponent({ ref: "ErrorCode" }, "notFound")).toBe("not-found");
    expect(fromComponent({ ref: "ErrorCode" }, "io-error", "value")).toBe("ioError");
  });

  it("carry json as JSON text and an absent option as null outside fields", () => {
    const action = { tag: "startTask", val: { taskId: "t", input: { selection: [1, "x"] } } };
    const inside = toComponent(ACTION, action);
    expect(inside).toEqual({
      tag: "start-task",
      val: { taskId: "t", input: '{"selection":[1,"x"]}', label: undefined },
    });
    expect(fromComponent(ACTION, inside, "value")).toEqual(action);
    expect(fromComponent({ ref: "Action" }, { tag: "none" }, "value")).toEqual({ tag: "none" });
    expect(fromComponent({ list: { option: "string" } }, [undefined, "a"], "value")).toEqual([null, "a"]);
    expect(fromComponent({ option: "json" }, undefined, "field")).toBeUndefined();
    expect(fromComponent({ option: "json" }, undefined, "value")).toBeNull();
    expect(fromComponent("bytes", new Uint8Array([1, 2]), "value")).toEqual(new Uint8Array([1, 2]));
  });

  it("refuse integers above the safe range, invalid JSON text and unknown cases", () => {
    expect(() => fromComponent("bigint", 2n ** 60n, "value")).toThrow(ComponentValueError);
    expect(() => fromComponent("json", "{nope", "value")).toThrow(ComponentValueError);
    expect(() => fromComponent(ACTION, { tag: "explode" }, "value")).toThrow(/Unknown case 'explode'/);
    expect(() => toComponent(ACTION, { tag: "explode" })).toThrow(/Unknown case 'explode'/);
  });
});
