// @vitest-environment happy-dom
import type { JobDto } from "@fdash-app/contracts";
import { activeTab } from "@fdash-app/web-core";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createFormatters } from "../features/panel/format.ts";
import { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { fakePlatform } from "../test-support/fake-platform.ts";
import { renderHookWithApp } from "../test-support/render.tsx";
import { useModules } from "./use-modules.ts";
import type { WebModule } from "./web-module.ts";

afterEach(cleanup);

const PLATFORM = fakePlatform().platform;

describe("the shell's modules", () => {
  it("do nothing while every module is switched off: typing, narrowing and the panel foot", () => {
    const store = new WorkspaceStore();
    const { result } = renderHookWithApp(() => useModules(store, PLATFORM, []));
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
      useModules(store, PLATFORM, [module("a", false), module("b", true), module("c", true)]),
    );
    result.current.type("x");
    expect(typed).toEqual(["a:x", "b:x"]);
    expect(result.current.narrowing(activeTab(store.getState()))?.serverFilter).toBe("b");
  });

  it("collect the details modules add to a job row, in module order, skipping those that add none", () => {
    const store = new WorkspaceStore();
    const module = (id: string, detail: string | null): WebModule => ({
      id,
      create: () => ({
        subscribe: () => () => undefined,
        jobDetail: ({ job }) => detail && `${detail} ${job.id}`,
      }),
    });
    const { result } = renderHookWithApp(() =>
      useModules(store, PLATFORM, [module("a", "first"), module("b", null), module("c", "last")]),
    );
    const job: JobDto = {
      id: "j",
      kind: "plan",
      status: "queued",
      label: { kind: "copy", items: { names: ["a.txt"], count: 1 } },
      progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
      createdAt: 1,
      attempt: 1,
    };
    const formats = createFormatters({ sizeFormat: "binary", dateFormat: "iso" });
    expect(result.current.jobDetails({ job, formats, now: 2 })).toEqual(["first j", "last j"]);
    expect(
      renderHookWithApp(() => useModules(store, PLATFORM, [])).result.current.jobDetails({
        job,
        formats,
        now: 2,
      }),
    ).toEqual([]);
  });

  it("hand the shown list's gestures to every module that follows them", () => {
    const store = new WorkspaceStore();
    const seen: string[] = [];
    const module = (id: string): WebModule => ({
      id,
      create: () => ({
        subscribe: () => () => undefined,
        listGesture: {
          move: (state) => seen.push(`${id} ${state === null ? "none" : state.phase}`),
          end: (kind) => seen.push(`${id} ${kind}`),
        },
      }),
    });
    const { result } = renderHookWithApp(() =>
      useModules(store, PLATFORM, [
        module("a"),
        { id: "b", create: () => ({ subscribe: () => () => undefined }) },
        module("c"),
      ]),
    );
    result.current.listGesture.move(null);
    result.current.listGesture.end("refresh");
    expect(seen).toEqual(["a none", "c none", "a refresh", "c refresh"]);
  });

  it("start each module that has a start once the shell is up, and hand them the platform's shared files", () => {
    const store = new WorkspaceStore();
    const started: string[] = [];
    const module = (id: string, start: boolean): WebModule => ({
      id,
      create: (host) => ({
        subscribe: () => () => undefined,
        ...(start
          ? { start: () => started.push(`${id} ${String(host.sharedFiles === PLATFORM.sharedFiles)}`) }
          : {}),
      }),
    });
    const { rerender } = renderHookWithApp(() =>
      useModules(store, PLATFORM, [module("a", true), module("b", false), module("c", true)]),
    );
    rerender();
    expect(started).toEqual(["a true", "c true"]);
  });
});
