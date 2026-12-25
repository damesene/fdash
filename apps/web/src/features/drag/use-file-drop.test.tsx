// @vitest-environment happy-dom
import type { EntryDto, VfsPathDto } from "@fdash-app/contracts";
import {
  createWorkspace,
  type DropContext,
  entryRows,
  type PanelIndex,
  withParentRow,
  workspaceReducer,
} from "@fdash-app/web-core";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FrameDesk } from "../frames/frame-desk.ts";
import { FrameDeskProvider } from "../frames/frame-desk-context.ts";
import type { DragEnvironment, DroppedItems, FileDragListener } from "./drag-environment.ts";
import { DropZones } from "./drop-zones.ts";
import { useFileDrop } from "./use-file-drop.ts";

afterEach(cleanup);

const dst: VfsPathDto = { rootId: "work", segments: ["dst"] };
const inbox: EntryDto = {
  path: { rootId: "work", segments: ["dst", "inbox"] },
  displayName: "inbox",
  kind: "directory",
  mtimeMs: 0,
  isHidden: false,
};

/** The left panel shows `dst` (its parent row and `inbox`), the right one the roots overview. */
function setup() {
  let workspace = createWorkspace({ panels: ["left", "right"], tabs: ["l1", "r1"] });
  workspace = workspaceReducer(workspace, { type: "navigate", location: dst });
  const rows = withParentRow(entryRows([inbox]), dst);
  const context: DropContext = {
    workspace,
    rowsOf: (panel: PanelIndex) => (panel === 0 ? rows : []),
    isWritable: (path) => path.rootId === "work",
  };
  render(
    [0, 1].map((panel) => (
      <section key={panel} aria-label={`Panel ${panel}`}>
        <div role="listbox" aria-label={`List ${panel}`}>
          {(panel === 0 ? rows : []).map((row, index) => (
            <div
              key={row.displayName}
              role="option"
              tabIndex={-1}
              aria-selected={false}
              aria-posinset={index + 1}
              aria-label={row.displayName}
            />
          ))}
        </div>
      </section>
    )),
  );
  const zones = new DropZones();
  for (const panel of [0, 1] as const) {
    zones.panel(panel, screen.getByRole("region", { name: `Panel ${panel}` }));
    zones.list(panel, screen.getByRole("listbox", { name: `List ${panel}` }));
  }
  let listener: FileDragListener | null = null;
  let under: Element | null = null;
  const stop = vi.fn();
  const environment: DragEnvironment = {
    elementAt: () => under,
    watchKeys: () => () => undefined,
    watchFileDrags: (watching) => {
      listener = watching;
      return stop;
    },
  };
  const onUpload = vi.fn();
  const desk = new FrameDesk();
  const hook = renderHook(() => useFileDrop(environment, zones, context, onUpload), {
    wrapper: ({ children }) => <FrameDeskProvider value={desk}>{children}</FrameDeskProvider>,
  });
  const files = () => {
    if (listener === null) throw new Error("Nobody watches file drags");
    return listener;
  };
  const point = (element: Element) => {
    under = element;
  };
  return { hook, files, point, onUpload, stop, desk };
}

const items: Promise<DroppedItems> = Promise.resolve({ files: [], folders: [], unreadable: [] });

describe("useFileDrop", () => {
  it("highlights the folder row under files dragged in and uploads a drop into it", () => {
    const { hook, files, point, onUpload } = setup();
    point(screen.getByRole("option", { name: "inbox" }));
    let allowed = false;
    act(() => {
      allowed = files().over(1, 1);
    });
    expect(allowed).toBe(true);
    expect(hook.result.current).toEqual({ kind: "row", panel: 0, name: "inbox", index: 1 });
    act(() => files().drop(1, 1, items));
    expect(onUpload).toHaveBeenCalledExactlyOnceWith(inbox.path, items);
    expect(hook.result.current).toBeNull();
  });

  it("refuses the roots overview: the browser shows not allowed and nothing uploads", () => {
    const { hook, files, point, onUpload } = setup();
    point(screen.getByRole("listbox", { name: "List 1" }));
    let allowed = true;
    act(() => {
      allowed = files().over(1, 1);
    });
    expect(allowed).toBe(false);
    expect(hook.result.current).toBeNull();
    act(() => files().drop(1, 1, items));
    expect(onUpload).not.toHaveBeenCalled();
  });

  it("keeps the pointer from plugins' pages while files are over the app, wherever they are", () => {
    const { files, desk } = setup();
    for (const end of [() => files().leave(), () => files().drop(1, 1, items)]) {
      act(() => void files().over(1, 1));
      expect(desk.getState().cover).toBe("pointer");
      act(end);
      expect(desk.getState().cover).toBeNull();
    }
  });

  it("clears the highlight when the drag leaves, and stops watching when unmounted", () => {
    const { hook, files, point, stop } = setup();
    point(screen.getByRole("listbox", { name: "List 0" }));
    act(() => void files().over(1, 1));
    expect(hook.result.current).toEqual({ kind: "panel", panel: 0 });
    act(() => files().leave());
    expect(hook.result.current).toBeNull();
    hook.unmount();
    expect(stop).toHaveBeenCalledOnce();
  });
});
