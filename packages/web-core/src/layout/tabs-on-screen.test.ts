import { expect, it } from "vitest";
import { createWorkspace } from "../workspace/workspace-state.ts";
import { tabsOnScreen } from "./tabs-on-screen.ts";

it("shows the active tab of each panel, or of the active one alone", () => {
  const workspace = createWorkspace({ panels: ["l", "r"], tabs: ["a", "b"] });
  expect(tabsOnScreen("dual", workspace).map((tab) => tab.id)).toEqual(["a", "b"]);
  expect(tabsOnScreen("single", workspace).map((tab) => tab.id)).toEqual(["a"]);
});
