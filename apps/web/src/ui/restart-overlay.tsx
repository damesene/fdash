import { BusyOverlay } from "@fdash-app/ui-kit";
import { useTranslation } from "react-i18next";
import { useRestartOverlay } from "../features/system/use-restart.ts";

/**
 * "Restarting…" over the whole app while fdash restarts (brief 11.11); once the core answers with
 * a new start the page reloads by itself (`onReload`).
 */
export function RestartOverlay({ onReload }: { readonly onReload: () => void }) {
  const { t } = useTranslation();
  return useRestartOverlay(onReload) ? <BusyOverlay label={t("app.restarting")} /> : null;
}
