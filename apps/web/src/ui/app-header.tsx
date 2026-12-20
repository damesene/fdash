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

/**
 * Title, notice and the buttons for upload, the jobs drawer, bookmarks and settings. On a phone the
 * title and buttons share one row and the notice gets a row of its own only when it has text.
 */
export function AppHeader(props: AppHeaderProps) {
  const { t } = useTranslation();
  return (
    <header className="fd-header">
      <h1>{t("app.title")}</h1>
      <p className="fd-notice" role="status">
        {props.notice}
      </p>
      {props.connected ? null : (
        <p className="fd-reconnecting" role="status">
          {t("app.reconnecting")}
        </p>
      )}
      <div className="fd-header-actions">
        <button type="button" disabled={!props.canUpload} onClick={props.onUpload}>
          <span className="fd-label">{t("app.upload")}</span>
        </button>
        <button
          type="button"
          aria-expanded={props.jobsOpen}
          aria-controls={props.jobsDrawerId}
          onClick={props.onToggleJobs}
        >
          <span className="fd-label">
            {props.activeJobs > 0 ? t("app.jobsActive", { count: props.activeJobs }) : t("app.jobs")}
          </span>
        </button>
        <button type="button" aria-haspopup="dialog" onClick={props.onBookmarks}>
          <span className="fd-label">{t("app.bookmarks")}</span>
        </button>
        <button type="button" disabled={props.settingsDisabled} onClick={props.onSettings}>
          <span className="fd-label">{t("app.settings")}</span>
        </button>
      </div>
    </header>
  );
}
