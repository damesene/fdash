import type { WhenValue } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { commandLook, type LookSource, lookTitle, variant } from "./command-look.ts";

const toggle: LookSource = {
  titleKey: "commands.view.toggleHidden",
  icon: "showHidden",
  variants: [
    variant("showHidden", { titleKey: "commands.view.hideHidden", icon: "hideHidden" }),
    variant("!showHidden", { titleKey: "commands.view.showHidden" }),
  ],
};

const lookup = (values: Record<string, WhenValue>) => (key: string) => values[key];

describe("commandLook", () => {
  it("takes the first variant whose clause holds, its missing parts from the command", () => {
    expect(commandLook(toggle, "x", lookup({ showHidden: true }))).toEqual({
      titleKey: "commands.view.hideHidden",
      icon: "hideHidden",
      fromPlugin: false,
    });
    expect(commandLook(toggle, "x", lookup({ showHidden: false }))).toEqual({
      titleKey: "commands.view.showHidden",
      icon: "showHidden",
      fromPlugin: false,
    });
  });

  it("is the command's own look without a lookup or without a matching variant", () => {
    const own = { titleKey: "commands.view.toggleHidden", icon: "showHidden", fromPlugin: false };
    expect(commandLook(toggle, "x")).toEqual(own);
    expect(
      commandLook({ ...toggle, variants: [variant("never", { icon: "lock" })] }, "x", lookup({})),
    ).toEqual(own);
  });

  it("keeps a plugin's title and SVG icon unless a variant replaces them", () => {
    const plugin: LookSource = {
      titleKey: "zip.pack",
      title: "Pack",
      iconSvg: "<svg/>",
      fromPlugin: true,
      variants: [
        variant("targetCount == 1", { title: "Pack one" }),
        variant("targetCount > 1", { title: "Pack many", iconSvg: "<svg><path d='M0 0'/></svg>" }),
      ],
    };
    expect(commandLook(plugin, "x", lookup({ targetCount: 1 }))).toEqual({
      titleKey: "zip.pack",
      title: "Pack one",
      icon: "command",
      iconSvg: "<svg/>",
      fromPlugin: true,
    });
    expect(commandLook(plugin, "x", lookup({ targetCount: 3 }))).toMatchObject({
      title: "Pack many",
      iconSvg: "<svg><path d='M0 0'/></svg>",
    });
  });

  it("names an unknown command by its id and translates titles without their own", () => {
    expect(lookTitle((key) => `t:${key}`, commandLook(undefined, "gone"))).toBe("gone");
    expect(lookTitle((key) => `t:${key}`, commandLook(toggle, "x"))).toBe("t:commands.view.toggleHidden");
  });

  it("refuses a built-in variant whose clause does not parse", () => {
    expect(() => variant("a &&", {})).toThrow(/Invalid when clause/);
  });
});
