import type { UserSettingsDto } from "@fdash-app/contracts";
import type { Platform } from "@fdash-app/web-core";
import { useLayoutEffect } from "react";

/**
 * Shows the theme of the settings around the app too, once they are here. The defaults that stand in until then say nothing. In the layout phase, as the theme tokens are read after it.
 */
export function useRememberedTheme(
  platform: Pick<Platform, "showTheme">,
  settings: Pick<UserSettingsDto, "theme"> | undefined,
): void {
  const theme = settings?.theme;
  useLayoutEffect(() => {
    if (theme !== undefined) platform.showTheme(theme);
  }, [platform, theme]);
}
