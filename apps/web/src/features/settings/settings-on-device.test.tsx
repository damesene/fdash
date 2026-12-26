// @vitest-environment happy-dom
import { USER_SETTINGS_DEFAULTS, type UserSettingsDto } from "@fdash-app/contracts";
import {
  type CoreClient,
  type DeviceScreen,
  type DeviceStateStore,
  encodeSettingsCopy,
  type StoredUserSettings,
  type UserSettingsChange,
  type UserSettingsPatch,
  withPatch,
} from "@fdash-app/web-core";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { AppProviders } from "../../app/app-providers.tsx";
import { createI18n } from "../../i18n/i18n.ts";
import { fakePlatform } from "../../test-support/fake-platform.ts";
import { useOldDeviceSettings } from "./use-old-device-settings.ts";
import { type SaveSettings, useSaveSettings, useSettings } from "./use-settings.ts";

afterEach(cleanup);

const PHONE: DeviceScreen = { touch: true, width: 390, height: 844 };
const TABLET: DeviceScreen = { touch: true, width: 820, height: 1180 };

/** A core that keeps the settings; `reachable: false` never answers. */
function core(start: StoredUserSettings, options: { reachable?: boolean; accepts?: boolean } = {}) {
  let stored = start;
  const sent: unknown[] = [];
  const client = {
    getSettings: () =>
      options.reachable === false
        ? new Promise(() => undefined)
        : Promise.resolve({ ok: true, value: stored }),
    updateSettings: async (call: { query?: { set: "phone" }; body: UserSettingsPatch; revision: number }) => {
      sent.push(call);
      if (options.accepts === false) {
        return { ok: false, error: { kind: "api", code: "UNSUPPORTED", message: "no" } };
      }
      if (call.revision !== stored.revision) {
        return { ok: false, error: { kind: "api", code: "CONFLICT", message: "changed" } };
      }
      stored = {
        ...withPatch(stored, call.query?.set ?? "everywhere", call.body),
        revision: stored.revision + 1,
      };
      return { ok: true, value: stored };
    },
  } as unknown as CoreClient;
  /** Another browser changes them. */
  const changeElsewhere = (change: UserSettingsPatch) => {
    stored = { ...withPatch(stored, "everywhere", change), revision: stored.revision + 1 };
  };
  return { client, sent, changeElsewhere, stored: () => stored };
}

const stored = (revision: number, change: Partial<StoredUserSettings> = {}): StoredUserSettings => ({
  revision,
  settings: USER_SETTINGS_DEFAULTS,
  sets: { phone: {} },
  ...change,
});

/** What the app shows of the settings. */
interface Seen {
  shown?: UserSettingsDto | undefined;
  save?: SaveSettings;
  /** The theme of every render, the first one included. */
  readonly themes: (string | undefined)[];
}

function Probe({ device, seen }: { readonly device: DeviceStateStore; readonly seen: Seen }) {
  const save = useSaveSettings();
  const shown = useSettings().data?.settings;
  useOldDeviceSettings(device, save);
  seen.themes.push(shown?.theme);
  useEffect(() => {
    seen.shown = shown;
    seen.save = save;
  });
  return null;
}

function start(options: {
  readonly client: CoreClient;
  readonly screen?: DeviceScreen;
  readonly copy?: unknown;
  readonly old?: unknown;
  readonly takenOver?: boolean;
}) {
  let screen = options.screen ?? { touch: false, width: 1920, height: 1080 };
  const listeners = new Set<() => void>();
  const { platform } = fakePlatform({
    deviceScreen: () => screen,
    onDeviceScreenChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  const copies: unknown[] = [];
  let kept = options.old;
  let takenOver = options.takenOver ?? false;
  const device: DeviceStateStore = {
    load: () => kept,
    save: (state) => {
      kept = state;
    },
    areSettingsTakenOver: () => takenOver,
    rememberSettingsTakenOver: () => {
      takenOver = true;
    },
  };
  const seen: Seen = { themes: [] };
  render(
    <AppProviders
      client={options.client}
      platform={platform}
      settingsCopy={{ load: () => options.copy, save: (copy) => void copies.push(copy) }}
      i18n={createI18n()}
    >
      <Probe device={device} seen={seen} />
    </AppProviders>,
  );
  return {
    themes: seen.themes,
    copies,
    kept: () => kept,
    takenOver: () => takenOver,
    shown: () => seen.shown,
    save: (change: UserSettingsChange) => act(async () => seen.save?.(change)),
    turnInto: (next: DeviceScreen) =>
      act(() => {
        screen = next;
        for (const listener of listeners) listener();
      }),
  };
}

describe("the settings on a device", () => {
  it("are those of the phone on a phone, and follow it when it is unfolded", async () => {
    const both = stored(1, { sets: { phone: { density: "comfortable" } } });
    const app = start({ client: core(both).client, screen: PHONE });
    await waitFor(() => expect(app.shown()?.density).toBe("comfortable"));
    app.turnInto(TABLET);
    expect(app.shown()?.density).toBe("compact");
  });

  it("are changed for the phone on a phone", async () => {
    const { client, sent } = core(stored(1));
    const app = start({ client, screen: PHONE });
    await waitFor(() => expect(app.shown()).toBeDefined());
    await app.save({ theme: "dark" });
    await waitFor(() => expect(app.shown()?.theme).toBe("dark"));
    expect(sent).toEqual([{ query: { set: "phone" }, body: { theme: "dark" }, revision: 1 }]);
  });
});

describe("the copy for the first paint", () => {
  const dark = { ...USER_SETTINGS_DEFAULTS, theme: "dark" } as const;

  it("holds from the first render until the core answers, and is then replaced", async () => {
    const app = start({
      client: core(stored(9)).client,
      copy: encodeSettingsCopy(stored(4, { settings: dark })),
    });
    expect(app.themes[0]).toBe("dark");
    await waitFor(() => expect(app.shown()?.theme).toBe("system"));
    await waitFor(() => expect(app.copies).toEqual([encodeSettingsCopy(stored(9))]));
  });

  it("is not what a change is based on", async () => {
    const { client, sent } = core(stored(9));
    const app = start({ client, copy: encodeSettingsCopy(stored(4)) });
    await app.save({ theme: "dark" });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent).toMatchObject([{ revision: 9 }]);
  });

  it("puts none of its shortcuts and viewers into a change made before the core has answered", async () => {
    const chosen = { defaultViewers: { ".log": "p.b" }, keymap: { "entry.move": ["F7"] } };
    const known = { defaultViewers: { ".log": "p.a" }, keymap: { "entry.copy": ["F6"] } };
    const { client, sent } = core(stored(9, { settings: { ...USER_SETTINGS_DEFAULTS, ...chosen } }));
    const copy = encodeSettingsCopy(stored(4, { settings: { ...USER_SETTINGS_DEFAULTS, ...known } }));
    const app = start({ client, copy, screen: PHONE });
    await app.save({ defaultViewers: { ".md": "p.m" }, keymap: { "entry.delete": ["F9"] } });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent).toEqual([
      {
        query: { set: "phone" },
        body: { defaultViewers: { ".md": "p.m" }, keymap: { "entry.delete": ["F9"] } },
        revision: 9,
      },
    ]);
  });

  it("stays when the core is not reached", async () => {
    const { client } = core(stored(9), { reachable: false });
    const app = start({ client, copy: encodeSettingsCopy(stored(4, { settings: dark })) });
    await act(async () => undefined);
    expect(app.shown()?.theme).toBe("dark");
    expect(app.copies).toEqual([]);
  });
});

describe("the settings the browser kept itself", () => {
  const old = { schemaVersion: 9, layout: "dual", density: "comfortable", split: 30, lastTouchDrop: "move" };
  const KEPT_STATE = { schemaVersion: 10, split: 30, lastTouchDrop: "move", screenSplits: {} };

  it("go to the server once, for this kind of device; the state stays", async () => {
    const { client, sent } = core(stored(1, { sets: { phone: { density: "compact" } } }));
    const app = start({ client, screen: PHONE, old });
    await waitFor(() => expect(app.kept()).toEqual(KEPT_STATE));
    expect(sent).toEqual([{ query: { set: "phone" }, body: { layout: "dual" }, revision: 1 }]);
    expect(app.shown()?.layout).toBe("dual");
  });

  it("stay for the next start when the core does not take them", async () => {
    const { client, sent } = core(stored(1), { accepts: false });
    const app = start({ client, old });
    await waitFor(() => expect(sent).toHaveLength(1));
    await act(async () => undefined);
    expect(app.kept()).toBe(old);
    expect(app.takenOver()).toBe(false);
  });

  it("leave what another browser took over at the same moment", async () => {
    const { client, sent, changeElsewhere, stored: now } = core(stored(1));
    const read = client.getSettings.bind(client);
    let isFirst = true;
    const app = start({
      client: {
        ...client,
        getSettings: async () => {
          const answer = await read();
          // The other browser is faster than this one's change.
          if (isFirst) changeElsewhere({ layout: "single" });
          isFirst = false;
          return answer;
        },
      },
      old,
    });
    await waitFor(() => expect(app.takenOver()).toBe(true));
    expect(sent).toHaveLength(2);
    expect(now().settings).toMatchObject({ layout: "single", density: "comfortable" });
  });

  it("are not taken over again when a tab with an older fdash writes them once more", async () => {
    const { client, sent } = core(stored(3));
    const app = start({ client, old, takenOver: true });
    await waitFor(() => expect(app.kept()).toEqual(KEPT_STATE));
    expect(sent).toEqual([]);
  });

  it("are done with in a browser that has none", async () => {
    const app = start({ client: core(stored(1)).client });
    await waitFor(() => expect(app.takenOver()).toBe(true));
    expect(app.kept()).toBeUndefined();
  });
});
