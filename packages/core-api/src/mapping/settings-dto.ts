import type { Revisioned, UserSettings, UserSettingsPatch } from "@fdash-app/application";
import type { UserSettingsDto } from "@fdash-app/contracts";
import { type DomainError, err, ok, type Result } from "@fdash-app/domain";
import { fromPathDto, toPathDto } from "../wire/path-dto.ts";

/** Personal settings as `GET` and `PATCH /me/settings` answer them (brief 13). */
export function toSettingsResponse(settings: Revisioned<UserSettings>): {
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

type SettingsPatchDto = {
  readonly [K in keyof UserSettingsDto]?:
    | UserSettingsDto[K]
    | (K extends "homeFolder" ? null : never)
    | undefined;
};

/** The settings a `PATCH /me/settings` body changes; `homeFolder: null` removes the home folder. */
export function toSettingsPatch(body: SettingsPatchDto): Result<UserSettingsPatch, DomainError> {
  const { homeFolder, ...given } = body;
  // A key sent as `undefined` (absent in JSON) changes nothing.
  const rest = Object.fromEntries(
    Object.entries(given).filter(([, value]) => value !== undefined),
  ) as UserSettingsPatch;
  if (homeFolder === undefined) return ok(rest);
  if (homeFolder === null) return ok({ ...rest, homeFolder: null });
  const home = fromPathDto(homeFolder);
  return home.ok ? ok({ ...rest, homeFolder: home.value }) : err(home.error);
}
