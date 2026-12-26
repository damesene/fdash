import { Button, Icon } from "@fdash-app/ui-kit";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { SettingsSaver } from "./use-settings-saver.ts";

/** What the strip below the page says about saving. */
export function SaveStatus({ status }: { readonly status: SettingsSaver["status"] }): ReactNode {
  const { t } = useTranslation();
  switch (status) {
    case "idle":
      return t("settings.atOnce");
    case "saving":
      return t("settings.savingNow");
    case "failed":
      return <span className="text-danger">{t("settings.notSaved")}</span>;
    case "saved":
      return (
        <span className="flex items-center gap-1.5">
          <Icon name="done" className="size-(--fd-icon-size)" />
          {t("settings.savedNow")}
        </span>
      );
  }
}

/** A failure that has no row of its own to stand at. */
export function StripProblem({
  text,
  onRetry,
}: {
  readonly text: string;
  readonly onRetry: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex min-w-0 flex-1 items-center gap-2 text-danger">
      <span className="min-w-0 flex-1 leading-tight">{text}</span>
      {onRetry === undefined ? null : (
        <Button size="sm" onClick={onRetry}>
          {t("settings.retry")}
        </Button>
      )}
    </div>
  );
}
