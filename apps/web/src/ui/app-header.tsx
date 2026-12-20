import { useTranslation } from "react-i18next";

export interface AppHeaderProps {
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

/** Title, status line and the buttons for upload, the jobs drawer and settings. */
export function AppHeader(props: AppHeaderProps) {
  const { t } = useTranslation();
  return (
    <header className="fd-header">
      <h1>{t("app.title")}</h1>
      <p className="fd-notice" role="status">
        {props.notice}
      </p>
      {props.connected ? null : <p role="status">{t("app.reconnecting")}</p>}
      <button type="button" disabled={!props.canUpload} onClick={props.onUpload}>
        {t("app.upload")}
      </button>
      <button
        type="button"
        aria-expanded={props.jobsOpen}
        aria-controls={props.jobsDrawerId}
        onClick={props.onToggleJobs}
      >
        {props.activeJobs > 0 ? t("app.jobsActive", { count: props.activeJobs }) : t("app.jobs")}
      </button>
      <button type="button" aria-haspopup="dialog" onClick={props.onBookmarks}>
        {t("app.bookmarks")}
      </button>
      <button type="button" disabled={props.settingsDisabled} onClick={props.onSettings}>
        {t("app.settings")}
      </button>
    </header>
  );
}
