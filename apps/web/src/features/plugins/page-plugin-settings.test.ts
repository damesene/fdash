import type { FormSchema, PluginSettingsResponseDto } from "@fdash-app/contracts";
import type { ClientResult, CoreClient, DeviceKind } from "@fdash-app/web-core";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { pagePluginSettings } from "./page-plugin-settings.ts";
import { pluginSettingsKey } from "./plugin-settings-query.ts";

const schema: FormSchema = {
  type: "object",
  properties: {
    wrap: { type: "boolean", default: false },
    lines: { type: "boolean", default: true },
    key: { type: "string", secret: true },
  },
};

const conflict = {
  ok: false as const,
  error: { kind: "api" as const, status: 409, code: "CONFLICT" as const, message: "Changed meanwhile" },
};

/** The core with one plugin's settings, which another window may change too. */
function setup(device: DeviceKind = "computer") {
  let stored: PluginSettingsResponseDto = {
    revision: 1,
    schema,
    values: {},
    sets: { phone: {} },
    secrets: { key: true },
  };
  const calls: string[] = [];
  /** Holds back the next answer of a `get`, which is what is stored when it was asked. */
  let held: Promise<void> | undefined;
  const client = {
    getPluginSettings: async (): Promise<ClientResult<PluginSettingsResponseDto>> => {
      calls.push("get");
      const value = stored;
      const until = held;
      held = undefined;
      await until;
      return { ok: true, value };
    },
    updatePluginSettings: async ({
      query,
      body,
      revision,
    }: Parameters<CoreClient["updatePluginSettings"]>[0]) => {
      calls.push(`patch ${String(revision)}`);
      if (revision !== stored.revision) return conflict;
      const values = body.values as PluginSettingsResponseDto["values"];
      stored =
        query?.set === "phone"
          ? { ...stored, revision: revision + 1, sets: { phone: { ...stored.sets.phone, ...values } } }
          : { ...stored, revision: revision + 1, values: { ...stored.values, ...values } };
      return { ok: true, value: stored };
    },
  } as unknown as CoreClient;
  const queryClient = new QueryClient();
  const page = pagePluginSettings({ client, queryClient, pluginId: "text-viewer", device: () => device });
  return {
    page,
    calls,
    stored: () => stored,
    cached: () => queryClient.getQueryData<PluginSettingsResponseDto>(pluginSettingsKey("text-viewer")),
    slowGet: () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      held = promise;
      return resolve;
    },
    changeElsewhere: (values: PluginSettingsResponseDto["values"]) => {
      stored = { ...stored, revision: stored.revision + 1, values: { ...stored.values, ...values } };
    },
  };
}

describe("the settings calls of a plugin's page", () => {
  it("save only the named fields, answer all values and keep them for the other pages", async () => {
    const { page, calls, stored, cached } = setup();
    expect(await page.settings()).toEqual({ ok: true, value: { wrap: false, lines: true } });
    expect(await page.saveSettings({ wrap: true })).toEqual({ ok: true, value: { wrap: true, lines: true } });
    expect(stored().values).toEqual({ wrap: true });
    expect(cached()).toEqual(stored());
    expect(calls).toEqual(["get", "patch 1"]);
  });

  it("change on a phone what holds there, and leave the other devices alone", async () => {
    const { page, stored } = setup("phone");
    expect(await page.saveSettings({ wrap: true })).toMatchObject({ value: { wrap: true, lines: true } });
    expect(stored()).toMatchObject({ values: {}, sets: { phone: { wrap: true } } });
  });

  it("try once more on settings changed meanwhile, and keep that change", async () => {
    const { page, calls, changeElsewhere } = setup();
    await page.settings();
    changeElsewhere({ lines: false });
    expect(await page.saveSettings({ wrap: true })).toMatchObject({ value: { wrap: true, lines: false } });
    expect(calls).toEqual(["get", "patch 1", "get", "patch 2"]);
  });

  it("give way to a newer answer that came first", async () => {
    const { page, cached, slowGet, changeElsewhere } = setup();
    await page.settings();
    changeElsewhere({ lines: false });
    const answer = slowGet();
    const read = page.settings();
    await page.saveSettings({ wrap: true });
    answer();
    expect(await read).toEqual({ ok: true, value: { wrap: true, lines: false } });
    expect(cached()).toMatchObject({ revision: 3, values: { wrap: true, lines: false } });
  });

  it("save quick changes one after the other", async () => {
    const { page, calls, stored } = setup();
    await page.settings();
    await Promise.all([true, false, true].map((wrap) => page.saveSettings({ wrap })));
    expect(calls).toEqual(["get", "patch 1", "patch 2", "patch 3"]);
    expect(stored().values).toEqual({ wrap: true });
  });

  it("refuse a secret and an unknown field, and change nothing", async () => {
    const { page, stored } = setup();
    for (const field of ["key", "other"]) {
      expect(await page.saveSettings({ wrap: true, [field]: "x" })).toMatchObject({
        ok: false,
        error: { code: "VALIDATION_ERROR" },
      });
    }
    expect(stored().revision).toBe(1);
  });
});
