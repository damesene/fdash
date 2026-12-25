import type { RootDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { createTab, DEFAULT_TAB_DEFAULTS, type TabLocation } from "../workspace/workspace-state.ts";
import { type TabTitle, tabTitles } from "./tab-titles.ts";

const root = (rootId: string, label: string): RootDto => ({
  path: { rootId, segments: [] },
  label,
  capabilities: {} as never,
});
const roots = [root("work", "work"), root("media", "media")];
const at = (rootId: string, ...segments: string[]): TabLocation => ({ rootId, segments });
const of = (...locations: TabLocation[]): readonly TabTitle[] =>
  tabTitles(
    locations.map((location, index) => createTab(`t${index}`, location, DEFAULT_TAB_DEFAULTS)),
    { roots, rootsLabel: "Roots" },
  );
/** What each tab shows. */
const shown = (...locations: TabLocation[]) =>
  of(...locations).map((title) => `${title.start}${title.middle}${title.name}`);

describe("tabTitles", () => {
  it("keeps a unique name short", () => {
    expect(of(at("work", "src"), at("work", "dst"), null)).toEqual([
      { name: "src", start: "", middle: "", title: "src" },
      { name: "dst", start: "", middle: "", title: "dst" },
      { name: "Roots", start: "", middle: "", title: "Roots" },
    ]);
  });

  it("shows the root and the name of duplicates in different roots, the folders between left out", () => {
    const titles = of(at("media", "music", "audio"), at("work", "x", "y", "audio"), at("work", "src"));
    expect(titles[0]).toEqual({ name: "audio", start: "/media/", middle: "…/", title: "/media/music/audio" });
    expect(titles[1]).toEqual({ name: "audio", start: "/work/", middle: "…/", title: "/work/x/y/audio" });
    expect(titles[2]).toEqual({ name: "src", start: "", middle: "", title: "src" });
  });

  it("keeps folders before the name until duplicates in the same root differ", () => {
    expect(shown(at("media", "lib", "a", "audio"), at("media", "lib", "b", "audio"))).toEqual([
      "/media/…/a/audio",
      "/media/…/b/audio",
    ]);
    expect(shown(at("media", "a", "x", "y", "audio"), at("media", "b", "x", "y", "audio"))).toEqual([
      "/media/a/x/y/audio",
      "/media/b/x/y/audio",
    ]);
  });

  it("gives each tab of a three-way tie only as much as it needs", () => {
    expect(
      shown(at("work", "p", "a", "x", "dst"), at("work", "p", "b", "x", "dst"), at("media", "q", "dst")),
    ).toEqual(["/work/…/a/x/dst", "/work/…/b/x/dst", "/media/…/dst"]);
  });

  it("shows a short path whole, without the ellipsis", () => {
    const titles = of(at("work", "dst"), at("media", "dst"));
    expect(titles[0]).toEqual({ name: "dst", start: "/work/", middle: "", title: "/work/dst" });
    expect(shown(at("work", "a", "dst"), at("work", "b", "dst"))).toEqual(["/work/a/dst", "/work/b/dst"]);
    // A root's own tab and a folder of the same name.
    expect(shown(at("media"), at("work", "media"))).toEqual(["/media", "/work/media"]);
  });

  it("keeps tabs on the same folder short", () => {
    expect(shown(at("work", "dst"), at("work", "dst"))).toEqual(["dst", "dst"]);
    expect(shown(null, null)).toEqual(["Roots", "Roots"]);
  });

  it("names byte segments as the path row does", () => {
    expect(
      shown(
        { rootId: "work", segments: ["a", { bytes: "Yf8=" }] },
        { rootId: "media", segments: ["b", { bytes: "Yf8=" }] },
      ),
    ).toEqual(["/work/…/a\\xFF", "/media/…/a\\xFF"]);
  });
});
