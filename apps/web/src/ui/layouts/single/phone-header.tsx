import { AppIcon, CountBadges, Glyph, IconButton } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import { APP_ICON_SRC } from "../app-icon.ts";
import { HeaderNotices } from "../header-notices.tsx";
import type { HeaderModel } from "../layout-props.ts";

/**
 * The phone header: the app icon (the title, named "fdash") and the header's commands as icon
 * buttons (named by their labels) share one row; the notice gets a row of its own only when it
 * has text.
 */
export function PhoneHeader({ notice, connected, actions, run }: HeaderModel) {
  const { t } = useTranslation();
  return (
    <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-header-bg px-2 py-1">
      <h1 className="m-0 flex">
        <AppIcon src={APP_ICON_SRC} label={t("app.title")} />
      </h1>
      <HeaderNotices notice={notice} connected={connected} className="order-1 flex-[1_1_8rem] basis-full" />
      <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-(--fd-control-gap)">
        {actions.map((action) => (
          <IconButton
            key={action.commandId}
            label={action.name}
            variant="ghost"
            aria-expanded={action.disclosure?.expanded}
            aria-controls={action.disclosure?.expanded === true ? action.disclosure.controls : undefined}
            disabled={!action.enabled}
            onClick={() => run(action.commandId)}
          >
            <Glyph source={action.icon} />
            <CountBadges badges={action.badges} placement="overlay" />
          </IconButton>
        ))}
      </div>
    </header>
  );
}
