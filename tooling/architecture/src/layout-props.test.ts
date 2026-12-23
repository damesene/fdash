import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LAYOUT_PROPS_FILE, layoutPropsViolations } from "./layout-props.ts";

/** Every layout gets the same props; one layout's parts go through generic slots (B5). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));

describe("layout props", () => {
  it("name no part of one layout", () => {
    expect(layoutPropsViolations(readFileSync(join(repo, LAYOUT_PROPS_FILE), "utf8"))).toEqual([]);
  });

  it("fail on a field for one layout's drawer or pager", () => {
    const source = [
      "interface WorkspaceModel {",
      "  readonly places: PlacesDrawerState;",
      "  readonly pagerOffset: number;",
      "  readonly placesSections: (props: PlacesSectionProps) => ReactNode;",
      "}",
    ].join("\n");
    expect(layoutPropsViolations(source)).toEqual([
      `${LAYOUT_PROPS_FILE}:2: "places" is one layout's part; use the generic surface slot`,
      `${LAYOUT_PROPS_FILE}:3: "pagerOffset" is one layout's part; use the generic surface slot`,
    ]);
  });
});
