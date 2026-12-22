import type { Revisioned, UserSettings, UserSettingsPatch } from "@fdash/application";
import { routes, type UserSettingsDto } from "@fdash/contracts";
import { fromPathDto, toPathDto } from "@fdash/core-api/wire";
import { type DomainError, err, ok, type Result } from "@fdash/domain";
import type { FastifyInstance } from "fastify";
import { type HttpContext, registerRoute } from "../register-route.ts";

/** Personal settings (brief 13): read, and change a subset based on a revision (`If-Match`). */
export function registerSettingsRoutes(app: FastifyInstance, context: HttpContext): void {
  const { useCases } = context.core;

  registerRoute(app, context, routes.getSettings, async ({ identity }) => {
    const settings = await useCases.getSettings.execute(identity);
    return settings.ok ? ok(toSettingsResponse(settings.value)) : settings;
  });

  registerRoute(app, context, routes.updateSettings, async ({ identity, body, baseRevision }) => {
    const patch = toSettingsPatch(body);
    if (!patch.ok) return patch;
    const updated = await useCases.updateSettings.execute(identity, patch.value, baseRevision);
    return updated.ok ? ok(toSettingsResponse(updated.value)) : updated;
  });
}

function toSettingsResponse(settings: Revisioned<UserSettings>): {
  revision: number;
  settings: UserSettingsDto;
} {
  const { homeFolder, keymap, actionBar, defaultViewers, ...rest } = settings.value;
  return {
    revision: settings.revision,
    settings: {
      ...rest,
      keymap: Object.fromEntries(Object.entries(keymap).map(([id, chords]) => [id, [...chords]])),
      actionBar: { browsing: [...actionBar.browsing], selection: [...actionBar.selection] },
      defaultViewers: { ...defaultViewers },
      ...(homeFolder === undefined ? {} : { homeFolder: toPathDto(homeFolder) }),
    },
  };
}

type SettingsPatchDto = { readonly [K in keyof UserSettingsDto]?: UserSettingsDto[K] | undefined };

function toSettingsPatch(body: SettingsPatchDto): Result<UserSettingsPatch, DomainError> {
  const { homeFolder, ...given } = body;
  // A key sent as `undefined` (absent in JSON) changes nothing.
  const rest = Object.fromEntries(
    Object.entries(given).filter(([, value]) => value !== undefined),
  ) as UserSettingsPatch;
  if (homeFolder === undefined) return ok(rest);
  const home = fromPathDto(homeFolder);
  return home.ok ? ok({ ...rest, homeFolder: home.value }) : err(home.error);
}
