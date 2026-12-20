import type { IconName } from "@fdash/ui-kit";
import type { BarItem } from "@fdash/web-core";
import type { TFunction } from "i18next";

/** A header command as every header draws it (as text or as an icon named by `label`). */
export interface HeaderAction {
  readonly commandId: string;
  readonly label: string;
  readonly icon: IconName;
  readonly enabled: boolean;
  /** A count shown on the icon (active jobs). */
  readonly badge?: string;
  /** The drawer or dialog the button opens (`aria-expanded`, `aria-controls`, `aria-haspopup`). */
  readonly expanded?: boolean;
  readonly controls?: string;
  readonly hasPopup?: "dialog";
}

/** The state of the jobs drawer the jobs toggle names. */
export interface JobsToggleState {
  /** Jobs queued, running or waiting for an answer. */
  readonly activeJobs: number;
  readonly jobsOpen: boolean;
  /** Id of the jobs drawer. */
  readonly jobsDrawerId: string;
}

/** The icon of each header command. */
const HEADER_ICONS: Readonly<Record<string, IconName>> = {
  "file.upload": "upload",
  "jobs.toggle": "jobs",
  "bookmarks.show": "bookmarks",
  "settings.open": "settings",
};

/**
 * The header's actions (`headerItems`, web-core) with their labels, icons and what they open. The
 * jobs toggle names its drawer and counts the active jobs.
 */
export function headerActions(
  t: TFunction,
  items: readonly BarItem[],
  jobs: JobsToggleState,
): HeaderAction[] {
  return items.map((item): HeaderAction => {
    const action = {
      commandId: item.commandId,
      label: t(item.labelKey),
      icon: HEADER_ICONS[item.commandId] ?? "more",
      enabled: item.enabled,
    };
    if (item.commandId === "jobs.toggle") {
      const { activeJobs } = jobs;
      return {
        ...action,
        ...(activeJobs > 0
          ? { label: t("app.jobsActive", { count: activeJobs }), badge: String(activeJobs) }
          : {}),
        expanded: jobs.jobsOpen,
        controls: jobs.jobsDrawerId,
      };
    }
    return item.commandId === "bookmarks.show" ? { ...action, hasPopup: "dialog" } : action;
  });
}
