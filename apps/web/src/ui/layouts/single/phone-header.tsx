import { AppIcon, Glyph, IconButton } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import { APP_ICON_SRC } from "../app-icon.ts";
import type { HeaderModel } from "../layout-props.ts";

/**
 * The phone header: the app icon (the title, named "fdash") and the header's commands as icon
 * buttons (named by their labels) share one row. The app's messages show in the status line
 * (owner decision 2026-12-21).
 */
export function PhoneHeader({ actions, run }: HeaderModel) {
  const { t } = useTranslation();
  return (
    <header className="flex items-center gap-x-2 border-b border-border bg-header-bg px-2 py-1">
      <h1 className="m-0 flex">
        <AppIcon src={APP_ICON_SRC} label={t("app.title")} />
      </h1>
      <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-(--fd-control-gap)">
        {actions.map((action) => (
          <IconButton
            key={action.commandId}
            label={action.name}
            variant="ghost"
            disabled={!action.enabled}
            onClick={() => run(action.commandId)}
          >
            <Glyph source={action.icon} />
          </IconButton>
        ))}
      </div>
    </header>
  );
}
