// @vitest-environment happy-dom
import { activeTab } from "@fdash-app/web-core";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { DragEnvironment } from "../features/drag/drag-environment.ts";
import { DropStateContext, DropZones } from "../features/drag/drop-zones.ts";
import { FrameDesk } from "../features/frames/frame-desk.ts";
import { FrameDeskProvider } from "../features/frames/frame-desk-context.ts";
import { ViewersProvider } from "../features/viewers/viewers-context.ts";
import { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { renderWithApp } from "../test-support/render.tsx";
import { PageView } from "./page-view.tsx";

afterEach(cleanup);

describe("a page that takes files", () => {
  it("is a place to drop them, but not while it says that it did not start", () => {
    const tab = activeTab(new WorkspaceStore().getState());
    const desk = new FrameDesk();
    const key = { tabId: tab.id, page: "organizer" };
    desk.keep([key], [key], { hidden: 0 });
    const zones = new DropZones();
    const view = {
      loaded: true,
      viewerOf: () => undefined,
      pageOf: () => undefined,
      run: () => undefined,
      isEnabled: () => true,
      fullWindow: false,
    };
    renderWithApp(
      <DropStateContext.Provider value={{ zones, highlight: null, dragging: true }}>
        <FrameDeskProvider value={desk}>
          <ViewersProvider value={view}>
            <PageView
              tab={tab}
              form="panel"
              active
              focusToken={0}
              name="Organizer"
              close={{ id: "page.close", label: "viewers.close" }}
              tools={[]}
              missing={undefined}
              icon="plugin"
              takesFiles
            />
          </ViewersProvider>
        </FrameDeskProvider>
      </DropStateContext.Provider>,
    );
    const under = {
      elementAt: () => screen.getByRole("group", { name: "Organizer" }),
    } as Partial<DragEnvironment> as DragEnvironment;
    const target = () => zones.targetAt(under, () => undefined, 5, 5);
    const place = { kind: "page", tabId: tab.id };
    expect(target()).toEqual(place);

    const [frame] = desk.getState().keeper.frames;
    if (frame === undefined) throw new Error("The desk keeps no frame");
    act(() => desk.setFailed(frame, true));
    expect(target()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(target()).toEqual(place);
  });
});
