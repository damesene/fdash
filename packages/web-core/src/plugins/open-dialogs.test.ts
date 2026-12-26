import { describe, expect, it } from "vitest";
import { OpenDialogs } from "./open-dialogs.ts";

function dialogs() {
  let limit: () => void = () => undefined;
  const open = new OpenDialogs((_ms, run) => {
    limit = run;
    return () => undefined;
  });
  return { open, pass: () => limit() };
}

describe("the dialogs of a window's plugins", () => {
  it("are waited for, also those on their way", async () => {
    const { open } = dialogs();
    expect(await open.whenNone(1)).toBe(true);
    const work = open.during(Promise.resolve().then(() => open.set("form", true)));
    const none = open.whenNone(1);
    await work;
    expect(open.isNone).toBe(false);
    open.set("form", false);
    expect(await none).toBe(true);
  });

  it("are not waited for longer than the limit, and work that fails opens none", async () => {
    const { open, pass } = dialogs();
    const failed = open.during(Promise.reject(new Error("no")));
    const none = open.whenNone(1);
    pass();
    expect(await none).toBe(false);
    await expect(failed).rejects.toThrow("no");
    expect(open.isNone).toBe(true);
  });
});
