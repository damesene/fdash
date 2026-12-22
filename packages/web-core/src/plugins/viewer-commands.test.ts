import type { VfsPathDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import type { Row } from "../listing/listing-view.ts";
import { createWorkspace, type WorkspaceAction } from "../workspace/workspace-state.ts";
import { followShownFile } from "./viewer-commands.ts";

const folder = (name: string): VfsPathDto => ({ rootId: "media", segments: ["Photos", name] });
const row = (name: string, kind: Row["kind"] = "file"): Row => ({
  name,
  displayName: name,
  kind,
  mtimeMs: 0,
  isHidden: false,
  path: folder(name),
  readOnly: false,
});

function setup(rows: readonly Row[] | undefined) {
  const actions: WorkspaceAction[] = [];
  const context = {
    workspace: createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] }),
    dispatch: (action: WorkspaceAction) => void actions.push(action),
    rowsOf: () => rows,
  };
  return { context, actions };
}

describe("followShownFile", () => {
  it("puts the cursor on the file a viewer shows when the active tab lists it", () => {
    const { context, actions } = setup([row("a.png"), row("b.png")]);
    followShownFile(context, folder("b.png"));
    expect(actions).toEqual([{ type: "setCursor", name: "b.png" }]);
  });

  it("leaves the cursor for a file the tab does not list (hidden, filtered, elsewhere) or while loading", () => {
    const listed = setup([row("a.png"), row("sub", "directory")]);
    followShownFile(listed.context, folder("c.png"));
    followShownFile(listed.context, folder("sub"));
    followShownFile(listed.context, { rootId: "other", segments: ["Photos", "a.png"] });
    expect(listed.actions).toEqual([]);
    const loading = setup(undefined);
    followShownFile(loading.context, folder("a.png"));
    expect(loading.actions).toEqual([]);
  });
});
