import { AppMenuButton, STRIP_DROP_REGION_MARK, TitleBar } from "@fdash-app/ui-kit";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { APP_ICON_SRC } from "../app-icon.ts";
import type { HeaderModel } from "../layout-props.ts";

export interface PhoneHeaderProps extends HeaderModel {
  /** The tab strip (`PhoneTabs`). */
  readonly tabs: ReactNode;
}

/**
 * The phone header, one row (owner decision 2026-12-21): the app menu (the app icon, named "fdash",
 * and a chevron; Upload and Settings in a sheet) and the tab strip, which scrolls sideways. The
 * app's messages show in the status line.
 */
export function PhoneHeader({ menuOpen, openMenu, attention, tabs }: PhoneHeaderProps) {
  const { t } = useTranslation();
  return (
    <TitleBar className="flex items-center gap-x-1 pr-(--fd-titlebar-end) pl-[calc(var(--fd-titlebar-start)+var(--fd-space))]">
      <h1 className="m-0 flex shrink-0">
        <AppMenuButton
          iconSrc={APP_ICON_SRC}
          label={t("app.title")}
          expanded={menuOpen}
          onOpen={openMenu}
          {...(attention === undefined ? {} : { attention })}
        />
      </h1>
      {/* The strip's drop region: a dragged tab dropped past the last tab goes to the end. */}
      <div {...STRIP_DROP_REGION_MARK} className="flex min-w-0 flex-1 self-stretch items-center">
        {tabs}
      </div>
    </TitleBar>
  );
}
