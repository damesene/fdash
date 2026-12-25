import { describe, expect, it } from "vitest";
import { folderIn } from "../testing/index.ts";
import { isWithin, trailAfter } from "./trail.ts";
import { workspaceReducer } from "./workspace.ts";
import { activeTab, createWorkspace, type TabLocation, type WorkspaceAction } from "./workspace-state.ts";

const media = { rootId: "media", segments: [] };
const movies = { rootId: "media", segments: ["Movies"] };
const alien = { rootId: "media", segments: ["Movies", "Alien"] };
const music = { rootId: "media", segments: ["Music"] };
const other = { rootId: "backup", segments: ["Movies"] };
const archive = { rootId: "media", segments: ["Movies", "pack.zip"] };
const inArchive = { rootId: "media", segments: ["docs", "a"], mount: { providerId: "zip", source: archive } };
const archiveRoot = { ...inArchive, segments: [] };

describe("isWithin", () => {
  it("holds for the location itself and every folder above it", () => {
    for (const ancestor of [null, media, movies, alien]) expect(isWithin(ancestor, alien)).toBe(true);
  });

  it("does not hold for a folder below, beside or on another root", () => {
    expect(isWithin(alien, movies)).toBe(false);
    expect(isWithin(music, alien)).toBe(false);
    expect(isWithin(other, alien)).toBe(false);
    expect(isWithin(movies, null)).toBe(false);
  });

  it("leads out of a mounted archive through its root to the folders holding it", () => {
    for (const ancestor of [archiveRoot, movies, media, null])
      expect(isWithin(ancestor, inArchive)).toBe(true);
    expect(isWithin(music, inArchive)).toBe(false);
    expect(isWithin(inArchive, movies)).toBe(false);
  });

  it("tells names by their exact bytes", () => {
    const raw = { rootId: "media", segments: [{ bytes: "TW92aWVz" }] };
    expect(isWithin(raw, alien)).toBe(false);
  });
});

describe("trailAfter", () => {
  it("keeps the trail when the tab goes up along it and starts a new one elsewhere", () => {
    expect(trailAfter(alien, movies)).toBe(alien);
    expect(trailAfter(alien, null)).toBe(alien);
    expect(trailAfter(alien, alien)).toBe(alien);
    expect(trailAfter(alien, music)).toBe(music);
    expect(trailAfter(movies, alien)).toBe(alien);
  });
});

describe("the trail in the workspace", () => {
  const go = (location: TabLocation): WorkspaceAction => ({ type: "navigate", location });
  const run = (...actions: WorkspaceAction[]) =>
    actions.reduce(workspaceReducer, createWorkspace({ panels: ["l", "r"], tabs: ["l1", "r1"] }));

  it("starts at the tab's folder", () => {
    expect(folderIn(activeTab(run())).trail).toBeNull();
    expect(folderIn(activeTab(run(go(alien)))).trail).toEqual(alien);
  });

  it("keeps the deeper folders while the tab goes up and back down the trail", () => {
    const state = run(go(alien), go(movies), go(media));
    expect(activeTab(state)).toMatchObject({ kindData: { location: media, trail: alien } });
    expect(folderIn(activeTab(run(go(alien), go(media), go(movies)))).trail).toEqual(alien);
  });

  it("starts a new trail when a folder off the trail opens, also by Back", () => {
    expect(folderIn(activeTab(run(go(alien), go(movies), go(music)))).trail).toEqual(music);
    const back = run(go(music), go(alien), go(movies), { type: "back" });
    expect(activeTab(back)).toMatchObject({ kindData: { location: alien, trail: alien } });
    expect(folderIn(activeTab(run(go(alien), go(music), { type: "back" }))).trail).toEqual(alien);
  });

  it("starts a new trail on a typed path to a folder on the old trail, but keeps it when the folder stays", () => {
    const typed = (location: TabLocation): WorkspaceAction => ({
      type: "navigate",
      location,
      freshTrail: true,
    });
    expect(activeTab(run(go(alien), go(media), typed(movies)))).toMatchObject({
      kindData: { location: movies, trail: movies },
    });
    const same = run(go(alien), go(movies), typed(movies));
    expect(activeTab(same)).toMatchObject({ kindData: { location: movies, trail: alien } });
    expect(workspaceReducer(same, typed(movies))).toBe(same);
  });

  it("leaves the state untouched by actions that do not move a tab", () => {
    const state = run(go(alien), go(movies));
    expect(workspaceReducer(state, { type: "focusPanel", panel: 0 })).toBe(state);
  });
});
