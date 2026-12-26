import { Button, Icon } from "@fdash-app/ui-kit";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { SaveProblem, SettingsSaver } from "./use-settings-saver.ts";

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

/**
 * A change that is not saved, where the page shown does not tell it itself: of this page, with the reason and another
 * try, or of another one, with the way there.
 */
export function StripProblem({
  problem: { text, retry, place },
  isHere,
  onShow,
}: {
  readonly problem: SaveProblem;
  readonly isHere: boolean;
  readonly onShow: () => void;
}) {
  const { t } = useTranslation();
  const { name } = place;
  return (
    <div role="alert" className="flex min-w-0 flex-1 items-center gap-2 text-danger">
      <span className="min-w-0 flex-1 py-1 leading-tight">
        {isHere ? t("settings.notSavedReason", { name, message: text }) : t("settings.notSavedAt", { name })}
      </span>
      {isHere ? (
        retry === undefined ? null : (
          <Button size="sm" onClick={retry}>
            {t("settings.retry")}
          </Button>
        )
      ) : (
        <Button size="sm" onClick={onShow}>
          {t("settings.showUnsaved")}
        </Button>
      )}
    </div>
  );
}
