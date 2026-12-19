import { describe, expect, it } from "vitest";
import { activeTab, createWorkspace, type WorkspaceAction, workspaceReducer } from "../model/workspace.ts";
import { CommandRegistry } from "./command-registry.ts";
import { WORKSPACE_COMMANDS, type WorkspaceCommandContext } from "./workspace-commands.ts";

describe("CommandRegistry", () => {
  it("runs enabled commands and reports unknown, disabled and failing ones", async () => {
    const registry = new CommandRegistry<{ allowed: boolean }>();
    const calls: string[] = [];
    registry.register({ id: "a", title: "A", run: () => void calls.push("a") });
    registry.register({ id: "b", title: "B", isEnabled: (c) => c.allowed, run: () => void calls.push("b") });
    registry.register({
      id: "c",
      title: "C",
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
    const unregister = registry.register({ id: "a", title: "A", run: () => undefined });
    expect(() => registry.register({ id: "a", title: "A2", run: () => undefined })).toThrow(
      "already registered",
    );
    unregister();
    expect(registry.get("a")).toBeUndefined();
  });

  it("lists available commands sorted by title", () => {
    const registry = new CommandRegistry<boolean>();
    registry.register({ id: "z", title: "Zebra", run: () => undefined });
    registry.register({ id: "a", title: "Apple", run: () => undefined });
    registry.register({ id: "h", title: "Hidden", isEnabled: (on) => on, run: () => undefined });
    expect(registry.available(false).map((c) => c.id)).toEqual(["a", "z"]);
  });
});

describe("workspace commands", () => {
  function setup() {
    const registry = new CommandRegistry<WorkspaceCommandContext>();
    for (const command of WORKSPACE_COMMANDS) registry.register(command);
    let workspace = createWorkspace("l1", "r1");
    let next = 0;
    const context = (): WorkspaceCommandContext => ({
      workspace,
      dispatch: (action: WorkspaceAction) => {
        workspace = workspaceReducer(workspace, action);
      },
      newTabId: () => `t${++next}`,
    });
    return { registry, context, state: () => workspace };
  }

  it("opens a tab at the current location and closes it again", async () => {
    const { registry, context, state } = setup();
    context().dispatch({ type: "navigate", location: { rootId: "media", segments: ["a"] } });
    await registry.execute("tab.new", context());
    expect(activeTab(state())).toMatchObject({ id: "t1", location: { rootId: "media", segments: ["a"] } });
    expect(await registry.execute("tab.close", context())).toEqual({ status: "ran" });
    expect(await registry.execute("tab.close", context())).toEqual({ status: "disabled", id: "tab.close" });
  });

  it("switches the focused panel", async () => {
    const { registry, context, state } = setup();
    await registry.execute("panel.focusOther", context());
    expect(state().activePanel).toBe(1);
  });
});
