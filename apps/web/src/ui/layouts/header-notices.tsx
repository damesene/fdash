import { cn } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";

export interface HeaderNoticesProps {
  readonly notice: string | null;
  readonly connected: boolean;
  /** Where the notices sit in the layout's header. */
  readonly className: string;
}

/** The app title and the header's notices: the latest notice and, while offline, reconnecting. */
export function HeaderNotices({ notice, connected, className }: HeaderNoticesProps) {
  const { t } = useTranslation();
  const text = cn("m-0 min-w-0 text-muted-fg wrap-anywhere", className);
  return (
    <>
      <h1 className="m-0 text-base font-semibold">{t("app.title")}</h1>
      {/* An empty notice takes no room; the live region stays so later text is announced. */}
      <p className={cn(text, "empty:sr-only")} role="status">
        {notice}
      </p>
      {connected ? null : (
        <p className={text} role="status">
          {t("app.reconnecting")}
        </p>
      )}
    </>
  );
}
