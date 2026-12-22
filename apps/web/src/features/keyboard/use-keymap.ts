import type { UserSettingsDto } from "@fdash-app/contracts";
import { buildKeymap, DEFAULT_DESKTOP_KEYMAP, type Keymap, knownOverrides } from "@fdash-app/web-core";
import { useMemo } from "react";

/**
 * The keymap in force: the default desktop keymap with the user's overrides for commands that
 * exist (`knownOverrides`; an override of a command no longer registered is ignored).
 */
export function useKeymap(
  overrides: UserSettingsDto["keymap"],
  registry: { get(id: string): unknown },
): Keymap {
  return useMemo(
    () =>
      buildKeymap(
        DEFAULT_DESKTOP_KEYMAP,
        knownOverrides(DEFAULT_DESKTOP_KEYMAP, overrides, (id) => registry.get(id) !== undefined),
      ),
    [overrides, registry],
  );
}
