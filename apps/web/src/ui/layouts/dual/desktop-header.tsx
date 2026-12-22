import { AppMenuButton, cn, MENU_BOUNDARY_MARK, STRIP_DROP_REGION_MARK, TitleBar } from "@fdash-app/ui-kit";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { APP_ICON_SRC } from "../app-icon.ts";
import type { HeaderModel } from "../layout-props.ts";
import { SPLIT_COLUMNS } from "./split-columns.ts";

export interface DesktopHeaderProps extends HeaderModel {
  /** The left panel's share in percent (the splitter's ratio). */
  readonly split: number;
  /** Each panel's tab strip (`PanelTabs`), left and right. */
  readonly tabs: readonly [ReactNode, ReactNode];
}

/**
 * The desktop header, one row (owner decision 2026-12-21) in the panels' columns: the app menu
 * (the logo, "fdash" and a chevron; Upload and Settings) and the left panel's tabs above the left
 * panel, and the right panel's tabs above the right one, after an empty space as wide as the menu,
 * so both panels' tabs start at the same offset from their panel's edge (`--fd-tabs-offset`). It is
 * the window's title bar under the Window Controls Overlay (`TitleBar`, ADR-0028): the OS buttons'
 * insets stay free and its empty parts drag the window. Each column is its strip's drop region
 * (`STRIP_DROP_REGION_MARK`, owner decision 2026-12-22): a dragged tab dropped anywhere in it,
 * past the tabs or over the app menu too, goes to that panel's strip; and a menu boundary
 * (`MENU_BOUNDARY_MARK`): a tab's menu stays above its panel when it fits.
 */
export function DesktopHeader({ menuOpen, openMenu, attention, split, tabs }: DesktopHeaderProps) {
  const { t } = useTranslation();
  return (
    <TitleBar>
      <div className={cn(SPLIT_COLUMNS, "h-full")} style={{ "--split": `${split}%` }}>
        <div {...STRIP_DROP_REGION_MARK} {...MENU_BOUNDARY_MARK} className="flex min-w-0">
          <div className="flex w-(--fd-tabs-offset) shrink-0 items-center pr-1 pl-[calc(var(--fd-titlebar-start)+var(--fd-space))]">
            <h1 className="m-0 flex min-w-0 flex-1 text-base">
              <AppMenuButton
                iconSrc={APP_ICON_SRC}
                label={t("app.title")}
                showName
                expanded={menuOpen}
                onOpen={openMenu}
                {...(attention === undefined ? {} : { attention })}
              />
            </h1>
          </div>
          {tabs[0]}
        </div>
        <span aria-hidden="true" className="w-px bg-border" />
        <div
          {...STRIP_DROP_REGION_MARK}
          {...MENU_BOUNDARY_MARK}
          className="flex min-w-0 pr-(--fd-titlebar-end)"
        >
          <span aria-hidden="true" className="w-(--fd-tabs-offset) shrink-0" />
          {tabs[1]}
        </div>
      </div>
    </TitleBar>
  );
}
