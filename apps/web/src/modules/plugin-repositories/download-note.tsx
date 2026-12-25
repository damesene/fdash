import { FormError } from "@fdash-app/ui-kit";
import { useTranslation } from "react-i18next";
import type { DownloadState } from "./plugin-downloads.ts";

/** In the entry a download was asked for in: that it runs, or why it failed. */
export function DownloadNote({ state, entry }: { readonly state: DownloadState; readonly entry: string }) {
  const { t } = useTranslation();
  const { running, failure } = state;
  if (running?.key === entry) {
    return (
      <p role="status" className="m-0 text-muted-fg">
        {t("pluginRepositories.downloading", { version: running.version })}
      </p>
    );
  }
  return failure?.key === entry ? <FormError>{failure.text}</FormError> : null;
}
