import type { UserSettingsDto } from "@fdash-app/contracts";
import type { Platform } from "@fdash-app/web-core";
import { useLayoutEffect } from "react";

/**
 * Tells the platform the theme of the settings once they are here, so that the next start has it from its first
 * paint. The defaults that stand in until then say nothing. In the layout phase, as the theme tokens are read after it.
 */
export function useRememberedTheme(
  platform: Pick<Platform, "rememberTheme">,
  settings: Pick<UserSettingsDto, "theme"> | undefined,
): void {
  const theme = settings?.theme;
  useLayoutEffect(() => {
    if (theme !== undefined) platform.rememberTheme(theme);
  }, [platform, theme]);
}
