import { describe, expect, it } from "vitest";
import { crumbsOf } from "./crumbs.ts";

const roots = [{ path: { rootId: "media", segments: [] }, label: "Media", capabilities: {} as never }];

describe("crumbsOf", () => {
  it("leads from the roots overview over the root to each folder, byte names displayed", () => {
    const crumbs = crumbsOf({ rootId: "media", segments: ["Movies", { bytes: "Yf8=" }] }, roots, "Roots");
    expect(crumbs.map((crumb) => crumb.label)).toEqual(["Roots", "Media", "Movies", "a\\xFF"]);
    expect(crumbs[2]?.location).toEqual({ rootId: "media", segments: ["Movies"] });
    expect(crumbs[0]?.location).toBeNull();
  });

  it("continues inside a mounted archive from the archive's crumbs", () => {
    const location = {
      rootId: "media",
      mount: { source: { rootId: "media", segments: ["a.zip"] }, providerId: "zip" },
      segments: ["docs"],
    };
    const crumbs = crumbsOf(location, roots, "Roots");
    expect(crumbs.map((crumb) => crumb.label)).toEqual(["Roots", "Media", "a.zip", "docs"]);
    expect(crumbs[2]?.location).toEqual({ ...location, segments: [] });
  });
});
