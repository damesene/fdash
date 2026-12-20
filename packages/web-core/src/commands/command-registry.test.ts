import { describe, expect, it } from "vitest";
import { CommandRegistry } from "./command-registry.ts";

describe("CommandRegistry", () => {
  it("runs enabled commands and reports unknown, disabled and failing ones", async () => {
    const registry = new CommandRegistry<{ allowed: boolean }>();
    const calls: string[] = [];
    registry.register({ id: "a", titleKey: "a", run: () => void calls.push("a") });
    registry.register({
      id: "b",
      titleKey: "b",
      isEnabled: (c) => c.allowed,
      run: () => void calls.push("b"),
    });
    registry.register({
      id: "c",
      titleKey: "c",
      run: () => {
        throw new Error("boom");
      },
    });
    expect(await registry.execute("a", { allowed: false })).toEqual({ status: "ran" });
    expect(await registry.execute("b", { allowed: false })).toEqual({ status: "disabled", id: "b" });
    expect(await registry.execute("x", { allowed: false })).toEqual({ status: "unknown", id: "x" });
    const failed = await registry.execute("c", { allowed: true });
    expect(failed.status).toBe("failed");
    expect(calls).toEqual(["a"]);
  });

  it("rejects duplicate ids and unregisters", () => {
    const registry = new CommandRegistry<null>();
    const unregister = registry.register({ id: "a", titleKey: "a", run: () => undefined });
    expect(() => registry.register({ id: "a", titleKey: "a2", run: () => undefined })).toThrow(
      "already registered",
    );
    unregister();
    expect(registry.get("a")).toBeUndefined();
  });

  it("lists available commands by id and tells whether one is enabled", () => {
    const registry = new CommandRegistry<boolean>();
    registry.register({ id: "z", titleKey: "zebra", run: () => undefined });
    registry.register({ id: "a", titleKey: "apple", run: () => undefined });
    registry.register({ id: "h", titleKey: "hidden", isEnabled: (on) => on, run: () => undefined });
    expect(registry.available(false).map((c) => c.id)).toEqual(["a", "z"]);
    expect(registry.all().map((c) => c.id)).toEqual(["a", "h", "z"]);
    expect(registry.isEnabled("h", false)).toBe(false);
    expect(registry.isEnabled("h", true)).toBe(true);
    expect(registry.isEnabled("missing", true)).toBe(false);
  });
});
