import { Button, cn, Icon, IconButton, type IconName } from "@fdash/ui-kit";
import type { Layout } from "@fdash/web-core";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

export interface AppHeaderProps {
  /** The single layout shows the buttons as icons (a phone); the dual one as text. */
  readonly layout: Layout;
  readonly notice: string | null;
  /** Whether live events arrive; while not, the header says it reconnects. */
  readonly connected: boolean;
  readonly canUpload: boolean;
  readonly onUpload: () => void;
  /** Jobs queued, running or waiting for an answer. */
  readonly activeJobs: number;
  readonly jobsOpen: boolean;
  /** Id of the jobs drawer (`aria-controls`). */
  readonly jobsDrawerId: string;
  readonly onToggleJobs: () => void;
  /** Opens roots, bookmarks and saved tab sets. */
  readonly onBookmarks: () => void;
  readonly settingsDisabled: boolean;
  readonly onSettings: () => void;
}

/**
 * Title, notice and the buttons for upload, the jobs drawer, bookmarks and settings. On a phone the
 * title and the icon buttons share one row and the notice gets a row of its own only when it has
 * text.
 */
export function AppHeader(props: AppHeaderProps) {
  const { t } = useTranslation();
  const single = props.layout === "single";
  const notice = cn("m-0 min-w-0 flex-[1_1_8rem] text-muted wrap-anywhere", single && "order-1 basis-full");
  const jobsLabel = props.activeJobs > 0 ? t("app.jobsActive", { count: props.activeJobs }) : t("app.jobs");
  return (
    <header
      className={cn(
        "flex flex-wrap items-center border-b border-border",
        single ? "gap-x-2 gap-y-1 px-2 py-1" : "gap-4 px-3 py-1",
      )}
    >
      <h1 className="m-0 text-base font-semibold">{t("app.title")}</h1>
      {/* An empty notice takes no room; the live region stays so later text is announced. */}
      <p className={cn(notice, "empty:sr-only")} role="status">
        {props.notice}
      </p>
      {props.connected ? null : (
        <p className={notice} role="status">
          {t("app.reconnecting")}
        </p>
      )}
      <div
        className={cn(
          "ml-auto flex min-w-0 items-center",
          single ? "flex-1 justify-end gap-(--fd-control-gap)" : "gap-4",
        )}
      >
        <HeaderButton
          single={single}
          icon="upload"
          label={t("app.upload")}
          disabled={!props.canUpload}
          onClick={props.onUpload}
        />
        <HeaderButton
          single={single}
          icon="jobs"
          label={jobsLabel}
          aria-expanded={props.jobsOpen}
          aria-controls={props.jobsDrawerId}
          onClick={props.onToggleJobs}
          badge={props.activeJobs > 0 ? String(props.activeJobs) : undefined}
        />
        <HeaderButton
          single={single}
          icon="bookmarks"
          label={t("app.bookmarks")}
          aria-haspopup="dialog"
          onClick={props.onBookmarks}
        />
        <HeaderButton
          single={single}
          icon="settings"
          label={t("app.settings")}
          disabled={props.settingsDisabled}
          onClick={props.onSettings}
        />
      </div>
    </header>
  );
}

interface HeaderButtonProps {
  readonly single: boolean;
  readonly icon: IconName;
  readonly label: string;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly badge?: string | undefined;
  readonly "aria-expanded"?: boolean;
  readonly "aria-controls"?: string;
  readonly "aria-haspopup"?: "dialog";
}

/** A header button: an icon named by its label on a phone, the label as text on the desktop. */
function HeaderButton({ single, icon, label, badge, ...rest }: HeaderButtonProps) {
  if (!single) {
    return (
      <Button className="min-w-0" {...rest}>
        <span className="block min-w-0 truncate">{label}</span>
      </Button>
    );
  }
  const content: ReactNode = (
    <>
      <Icon name={icon} />
      {badge === undefined ? null : (
        <span className="absolute top-0 right-0 min-w-4 rounded-full bg-accent px-1 text-meta leading-4 text-accent-fg">
          {badge}
        </span>
      )}
    </>
  );
  return (
    <IconButton label={label} variant="ghost" {...rest}>
      {content}
    </IconButton>
  );
}
