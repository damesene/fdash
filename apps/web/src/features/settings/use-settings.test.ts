// @vitest-environment happy-dom
import { USER_SETTINGS_DEFAULTS, type VfsPathDto } from "@fdash-app/contracts";
import type {
  CoreClient,
  StoredUserSettings,
  UserSettingsChange,
  UserSettingsPatch,
} from "@fdash-app/web-core";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { saveSettings, useSaveSettings, useSavingSettings, useSettings } from "./use-settings.ts";

afterEach(cleanup);

const settings = USER_SETTINGS_DEFAULTS;
const sets = { phone: {} };

/** A core whose settings are at `revision`; every accepted change increments it. */
function fakeCore(start: number) {
  let revision = start;
  const sent: number[] = [];
  const client = {
    getSettings: async () => ({ ok: true, value: { revision, settings, sets } }),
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
      return { ok: true, value: { revision, settings, sets } };
    },
  } as unknown as CoreClient;
  return { client, sent };
}

const change = { edit: { theme: "dark" }, target: "everywhere" } as const;
const at = (revision: number): StoredUserSettings => ({ revision, settings, sets });

describe("saveSettings", () => {
  /** A core that answers `CONFLICT` to anything not based on `now`, and what it was sent. */
  function changedElsewhere(now: StoredUserSettings) {
    const calls: unknown[] = [];
    const client = {
      getSettings: async () => ({ ok: true, value: now }),
      updateSettings: async (call: { readonly revision: number }) => {
        calls.push(call);
        return call.revision === now.revision
          ? { ok: true, value: now }
          : { ok: false, error: { kind: "api", code: "CONFLICT", message: "changed" } };
      },
    } as unknown as CoreClient;
    return { client, calls };
  }
  const old = {
    ...at(4),
    settings: { ...settings, defaultViewers: { ".log": "p.a" }, keymap: { "entry.copy": ["F6"] } },
  };
  // Another device chose another viewer for .log and keys for a command meanwhile.
  const now = {
    ...at(5),
    settings: {
      ...settings,
      defaultViewers: { ".log": "p.b" },
      keymap: { "entry.copy": ["F6"], "entry.move": ["F7"] },
    },
  };

  it("keeps the shortcuts and viewers changed elsewhere when it is made again after a conflict", async () => {
    const { client, calls } = changedElsewhere(now);
    const edit = { keymap: { "entry.delete": ["F9"] }, defaultViewers: { ".md": "p.m" } };
    await saveSettings(client, { edit, target: "everywhere" }, old);
    expect(calls).toEqual([
      {
        body: {
          keymap: { "entry.copy": ["F6"], "entry.delete": ["F9"] },
          defaultViewers: { ".log": "p.a", ".md": "p.m" },
        },
        revision: 4,
      },
      {
        body: {
          keymap: { "entry.copy": ["F6"], "entry.move": ["F7"], "entry.delete": ["F9"] },
          defaultViewers: { ".log": "p.b", ".md": "p.m" },
        },
        revision: 5,
      },
    ]);
  });

  it("names the set and gives it nothing that was not changed for it", async () => {
    const { client, calls } = changedElsewhere(now);
    const edit = { defaultViewers: { ".md": "p.m" } };
    await saveSettings(client, { edit, target: "phone" }, old);
    const body = { defaultViewers: { ".md": "p.m" } };
    expect(calls).toEqual([
      { query: { set: "phone" }, body, revision: 4 },
      { query: { set: "phone" }, body, revision: 5 },
    ]);
  });

  it("sends nothing when the core has it already", async () => {
    const { client, sent } = fakeCore(2);
    const nothing = { edit: () => ({}), target: "everywhere" } as const;
    expect(await saveSettings(client, nothing, at(2))).toMatchObject({ stored: { revision: 2 } });
    expect(sent).toEqual([]);
  });

  it("saves based on the revision it was given", async () => {
    const { client, sent } = fakeCore(2);
    expect((await saveSettings(client, change, at(2))).outcome).toBe("saved");
    expect(sent).toEqual([2]);
  });

  it("reads again and applies the change on top after a conflict", async () => {
    const { client, sent } = fakeCore(5);
    const result = await saveSettings(client, change, at(3));
    expect(result).toMatchObject({ outcome: "mergedAfterConflict", stored: { revision: 6 } });
    expect(sent).toEqual([3, 5]);
  });
});

/** A core that answers a change only when told to, as one behind a slow connection does. */
function slowCore() {
  let stored = { revision: 1, settings: { ...settings } as Record<string, unknown>, sets };
  const waiting: ((accept: boolean) => void)[] = [];
  const sent: { readonly body: UserSettingsPatch; readonly revision: number }[] = [];
  const client = {
    getSettings: async () => ({ ok: true, value: stored }),
    updateSettings: (call: { readonly body: UserSettingsPatch; readonly revision: number }) => {
      sent.push(call);
      return new Promise((resolve) => {
        waiting.push((accept) => {
          if (!accept) return resolve({ ok: false, error: { kind: "network" } });
          stored = {
            ...stored,
            revision: stored.revision + 1,
            settings: { ...stored.settings, ...call.body },
          };
          resolve({ ok: true, value: stored });
        });
      });
    },
  } as unknown as CoreClient;
  const answer = async (accept: boolean) => {
    await waitFor(() => expect(waiting).toHaveLength(1));
    await act(async () => waiting.shift()?.(accept));
  };
  return { client, sent, answer };
}

const movies = { rootId: "media", segments: ["Movies"] };
const music = { rootId: "media", segments: ["Music"] };

async function shownSettings(client: CoreClient) {
  const ends: string[] = [];
  const { result } = renderHookWithApp(
    () => ({ query: useSettings(), save: useSaveSettings(), saving: useSavingSettings() }),
    client,
  );
  await waitFor(() => expect(result.current.query.data).toBeDefined());
  return {
    showsHome: (home?: VfsPathDto) =>
      waitFor(() => expect(result.current.query.data?.settings.homeFolder).toEqual(home)),
    revision: () => result.current.query.data?.revision,
    save: (change: UserSettingsChange, name = "save") =>
      act(async () =>
        result.current.save(change, {
          onSuccess: ({ outcome }) => void ends.push(`${name}: ${outcome}`),
          onError: () => void ends.push(`${name}: failed`),
        }),
      ),
    saving: () => result.current.saving,
    /** How the saves ended, in that order. */
    ends,
  };
}

describe("useSaveSettings", () => {
  it("shows a change at once, before the core has answered, and keeps it afterwards", async () => {
    const { client, answer } = slowCore();
    const shown = await shownSettings(client);
    await shown.save({ homeFolder: movies });
    await shown.showsHome(movies);
    expect(shown.revision()).toBe(1);
    await answer(true);
    await waitFor(() => expect(shown.revision()).toBe(2));
    await shown.showsHome(movies);
  });

  it("goes back to the stored settings when saving fails", async () => {
    const { client, answer } = slowCore();
    const shown = await shownSettings(client);
    await shown.save({ homeFolder: movies });
    await answer(true);
    await shown.save({ homeFolder: music });
    await shown.showsHome(music);
    await answer(false);
    await waitFor(() => expect(shown.ends).toEqual(["save: saved", "save: failed"]));
    await shown.showsHome(movies);
  });

  it("shows no home folder at once when it is removed", async () => {
    const { client, answer } = slowCore();
    const shown = await shownSettings(client);
    await shown.save({ homeFolder: movies });
    await answer(true);
    await shown.showsHome(movies);
    await shown.save({ homeFolder: null });
    await shown.showsHome();
  });

  it("saves changes one after another, so the last one made is the one kept", async () => {
    const { client, sent, answer } = slowCore();
    const shown = await shownSettings(client);
    await shown.save({ homeFolder: movies });
    await shown.save({ homeFolder: music });
    await shown.showsHome(music);
    expect(sent).toHaveLength(1);
    await answer(true);
    await shown.showsHome(music);
    await answer(true);
    await waitFor(() => expect(shown.revision()).toBe(3));
    expect(sent.map((call) => call.revision)).toEqual([1, 2]);
    await shown.showsHome(music);
  });

  it.each([
    [true, "first: saved"],
    [false, "first: failed"],
  ])(
    "tells the end of each of two saves in quick succession (the first accepted: %s)",
    async (accepted, end) => {
      const { client, answer } = slowCore();
      const shown = await shownSettings(client);
      await shown.save({ homeFolder: movies }, "first");
      await shown.save({ showHidden: true }, "second");
      await answer(accepted);
      await waitFor(() => expect(shown.ends).toEqual([end]));
      expect(shown.saving()).toBe(true);
      await answer(true);
      await waitFor(() => expect(shown.ends).toEqual([end, "second: saved"]));
      await waitFor(() => expect(shown.saving()).toBe(false));
    },
  );
});

it("a slow answer does not replace a newer one that came first", async () => {
  const waiting: ((value: unknown) => void)[] = [];
  const dark = { revision: 2, settings: { ...settings, theme: "dark" }, sets };
  const client = {
    getSettings: () => new Promise((resolve) => waiting.push(resolve)),
    updateSettings: async () => ({ ok: true, value: dark }),
  } as unknown as CoreClient;
  const { result } = renderHookWithApp(() => {
    const query = useSettings();
    return { query, isFetching: query.isFetching, save: useSaveSettings() };
  }, client);
  const answer = (value: unknown) => act(async () => waiting.shift()?.({ ok: true, value }));
  await answer(at(1));
  await waitFor(() => expect(result.current.query.data?.revision).toBe(1));
  act(() => void result.current.query.refetch());
  await act(async () => result.current.save({ theme: "dark" }));
  await waitFor(() => expect(result.current.query.data?.revision).toBe(2));
  await answer(at(1));
  await waitFor(() => expect(result.current.isFetching).toBe(false));
  expect(result.current.query.data).toMatchObject({ revision: 2, settings: { theme: "dark" } });
  // A core restored from a backup answers an older revision, and it holds.
  act(() => void result.current.query.refetch());
  await answer(at(1));
  await waitFor(() => expect(result.current.query.data?.revision).toBe(1));
});
