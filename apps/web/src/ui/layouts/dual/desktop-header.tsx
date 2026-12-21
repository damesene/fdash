import { AppIcon, Button, CountBadges, LeadingIcon } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import { APP_ICON_SRC } from "../app-icon.ts";
import { HeaderNotices } from "../header-notices.tsx";
import type { HeaderModel } from "../layout-props.ts";

/**
 * The desktop header: the app icon and title, notices and the header's commands on one row, each
 * a button with the command's icon and its text (owner decision 2026-12-20).
 */
export function DesktopHeader({ notice, connected, actions, run }: HeaderModel) {
  const { t } = useTranslation();
  return (
    <header className="flex flex-wrap items-center gap-4 border-b border-border bg-header-bg px-3 py-1">
      <h1 className="m-0 flex items-center gap-1.5 text-base font-semibold">
        <AppIcon src={APP_ICON_SRC} />
        {t("app.title")}
      </h1>
      <HeaderNotices notice={notice} connected={connected} className="flex-[1_1_8rem]" />
      <div className="ml-auto flex min-w-0 items-center gap-4">
        {actions.map((action) => (
          <Button
            key={action.commandId}
            className="min-w-0"
            aria-label={action.name === action.label ? undefined : action.name}
            aria-expanded={action.disclosure?.expanded}
            aria-controls={action.disclosure?.expanded === true ? action.disclosure.controls : undefined}
            disabled={!action.enabled}
            onClick={() => run(action.commandId)}
          >
            <LeadingIcon name={action.icon} />
            <span className="block min-w-0 truncate">{action.label}</span>
            <CountBadges badges={action.badges} placement="inline" />
          </Button>
        ))}
      </div>
    </header>
  );
}
