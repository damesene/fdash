import type { CoreClient } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { saveSettings } from "./use-settings.ts";

const settings = {
  theme: "system",
  dateFormat: "locale",
  sizeFormat: "binary",
  keymap: {},
  defaultConflictPolicy: "ask",
  newTabLocation: "home",
  defaultViewMode: "details",
  defaultSort: { key: "name", dir: "asc" },
  showHidden: false,
  actionBar: { browsing: [], selection: [] },
} as const;

/** A core whose settings are at `revision`; every accepted change increments it. */
function fakeCore(start: number) {
  let revision = start;
  const sent: number[] = [];
  const client = {
    getSettings: async () => ({ ok: true, value: { revision, settings } }),
    updateSettings: async ({ revision: base }: { revision: number }) => {
      sent.push(base);
      if (base !== revision) {
        return {
          ok: false,
          error: {
            kind: "api",
            code: "CONFLICT",
            message: "changed",
            details: { currentRevision: revision },
          },
        };
      }
      revision += 1;
      return { ok: true, value: { revision, settings } };
    },
  } as unknown as CoreClient;
  return { client, sent };
}

describe("saveSettings", () => {
  it("saves based on the revision it was given", async () => {
    const { client, sent } = fakeCore(2);
    expect((await saveSettings(client, { theme: "dark" }, 2)).outcome).toBe("saved");
    expect(sent).toEqual([2]);
  });

  it("reads again and applies the change on top after a conflict", async () => {
    const { client, sent } = fakeCore(5);
    const result = await saveSettings(client, { theme: "dark" }, 3);
    expect(result).toMatchObject({ outcome: "mergedAfterConflict", stored: { revision: 6 } });
    expect(sent).toEqual([3, 5]);
  });
});
