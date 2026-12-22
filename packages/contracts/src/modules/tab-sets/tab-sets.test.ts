import { describe, expect, it } from "vitest";
import { MAX_TABS_PER_PANEL } from "../../settings.ts";
import { checkUserDataValue } from "../../user-data/user-data-registry.ts";
import { MAX_TAB_SETS, TAB_SETS_DATA } from "./index.ts";

const path = (name: string) => ({ rootId: "media", segments: [name] });
const tabs = (count: number) => Array.from({ length: count }, (_, index) => path(`t${index}`));
const check = (value: unknown) => checkUserDataValue(TAB_SETS_DATA, value, 1024 * 1024).ok;

describe("the tab sets declaration", () => {
  it("keeps at most the limit of sets, each a name and both panels' folders", () => {
    expect(TAB_SETS_DATA.limits.maxItems).toBe(MAX_TAB_SETS);
    expect(check({ name: "Work", panels: [[], []] })).toBe(true);
    expect(check({ name: "Many", panels: [tabs(MAX_TABS_PER_PANEL), tabs(MAX_TABS_PER_PANEL)] })).toBe(true);
  });

  it("refuses an empty name, too many tabs in a panel and unknown fields", () => {
    expect(check({ name: "", panels: [[], []] })).toBe(false);
    expect(check({ name: "Left", panels: [tabs(MAX_TABS_PER_PANEL + 1), []] })).toBe(false);
    expect(check({ name: "Right", panels: [[], tabs(MAX_TABS_PER_PANEL + 1)] })).toBe(false);
    expect(check({ name: "Extra", panels: [[], []], id: "x" })).toBe(false);
  });
});
