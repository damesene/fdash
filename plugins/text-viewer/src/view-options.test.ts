import type { FrameContext, FramePage } from "@fdash-app/plugin-sdk/web";
import { describe, expect, it, vi } from "vitest";
import { ViewOptions } from "./view-options.ts";

function pageWith(settings: Awaited<ReturnType<FramePage["settings"]>>) {
  let tell: (context: FrameContext) => void = () => undefined;
  const saveSettings = vi.fn<FramePage["saveSettings"]>((values) =>
    Promise.resolve({ ...settings, ...values }),
  );
  const page = {
    settings: () => Promise.resolve(settings),
    saveSettings,
    onContext: (listener: typeof tell) => {
      tell = listener;
    },
  };
  const told = (values: NonNullable<typeof settings>) =>
    tell({ locale: "en", device: "computer", shown: true, settings: values });
  return { page, saveSettings, told };
}

describe("ViewOptions", () => {
  it("has what is saved, else the default", async () => {
    const saved = new ViewOptions(pageWith({ wordWrap: false }).page);
    await saved.load();
    expect(saved.isOn("wordWrap")).toBe(false);
    const none = new ViewOptions(pageWith(undefined).page);
    await none.load();
    expect(none.isOn("wordWrap")).toBe(true);
  });

  it("switches at once, saves, and follows a change made elsewhere", async () => {
    const { page, saveSettings, told } = pageWith({ wordWrap: true });
    const options = new ViewOptions(page);
    await options.load();
    const changed = vi.fn();
    options.onChanged = changed;
    const done = options.toggle("wordWrap");
    expect(options.isOn("wordWrap")).toBe(false);
    // Said by fdash before it had the new value.
    told({ wordWrap: true });
    expect(options.isOn("wordWrap")).toBe(false);
    await done;
    expect(saveSettings).toHaveBeenCalledWith({ wordWrap: false });
    told({ wordWrap: true });
    expect(changed.mock.calls).toEqual([
      ["wordWrap", false],
      ["wordWrap", true],
    ]);
  });

  it("goes back and says so when it cannot be saved", async () => {
    const { page, saveSettings } = pageWith({ wordWrap: true });
    saveSettings.mockRejectedValue(new Error("no"));
    const options = new ViewOptions(page);
    const failed = vi.fn();
    options.onNotSaved = failed;
    await options.toggle("wordWrap");
    expect(options.isOn("wordWrap")).toBe(true);
    expect(failed).toHaveBeenCalledTimes(1);
  });
});
