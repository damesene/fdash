import { ICON_NAMES } from "@fdash/ui-kit";
import { COMMAND_ICONS, GENERIC_COMMAND_ICON } from "@fdash/web-core";
import { describe, expect, it } from "vitest";
import { iconOf } from "./command-icon.ts";

describe("command icons", () => {
  it("ui-kit knows every icon a web-core command can name", () => {
    const known = new Set<string>(ICON_NAMES);
    expect(COMMAND_ICONS.filter((name) => !known.has(name))).toEqual([]);
  });

  it("draws a command's own icon, the generic one for a command without one", () => {
    expect(iconOf({ icon: "paste" })).toBe("paste");
    expect(iconOf({})).toBe(GENERIC_COMMAND_ICON);
    expect(iconOf(undefined)).toBe(GENERIC_COMMAND_ICON);
  });
});
