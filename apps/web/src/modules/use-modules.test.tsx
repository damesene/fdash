// @vitest-environment happy-dom
import { activeTab } from "@fdash/web-core";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { renderHookWithApp } from "../test-support/render.tsx";
import { useModules } from "./use-modules.ts";
import type { WebModule } from "./web-module.ts";

afterEach(cleanup);

describe("the shell's modules", () => {
  it("do nothing while every module is switched off: typing, narrowing and the panel foot", () => {
    const store = new WorkspaceStore();
    const { result } = renderHookWithApp(() => useModules(store, () => "id", []));
    expect(() => result.current.type("abc")).not.toThrow();
    expect(result.current.narrowing(activeTab(store.getState()))).toBeNull();
    expect(result.current.panelFooter(0, "t")).toEqual([]);
    expect(result.current.instances).toEqual([]);
  });

  it("hand typed text to the first module that takes it, and narrow by the first that narrows", () => {
    const store = new WorkspaceStore();
    const typed: string[] = [];
    const keeps = () => true;
    const module = (id: string, takes: boolean): WebModule => ({
      id,
      strings: {},
      create: () => ({
        subscribe: () => () => undefined,
        type: (text) => {
          typed.push(`${id}:${text}`);
          return takes;
        },
        narrowing: () => (takes ? { keeps, serverFilter: id } : null),
      }),
    });
    const { result } = renderHookWithApp(() =>
      useModules(store, () => "id", [module("a", false), module("b", true), module("c", true)]),
    );
    result.current.type("x");
    expect(typed).toEqual(["a:x", "b:x"]);
    expect(result.current.narrowing(activeTab(store.getState()))?.serverFilter).toBe("b");
  });
});
