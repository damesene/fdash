import { Button } from "@fdash-app/ui-kit";
import { restartAttention } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import type { PluginsPageState } from "./use-plugins-page.ts";

/** In the strip of the plugins pages: that changes wait for a restart, and the restart; or the one that is planned. */
export function RestartNotice({
  restart,
  restartActions,
}: Pick<PluginsPageState, "restart" | "restartActions">) {
  const { t } = useTranslation();
  if (!restartAttention(restart)) return null;
  const scheduled = restart?.status === "scheduled";
  return (
    <section aria-label={t("plugins.restart.notice")} className="flex min-w-0 flex-1 items-center gap-2">
      <p className="m-0 min-w-0 flex-1 leading-tight">
        {scheduled
          ? t("plugins.restart.scheduled", { count: restart?.runningJobs ?? 0 })
          : t("plugins.restart.notice")}
      </p>
      {scheduled ? (
        <Button size="sm" onClick={restartActions.cancel}>
          {t("plugins.restart.cancel")}
        </Button>
      ) : (
        <>
          <Button size="sm" onClick={() => restartActions.request("afterJobs")}>
            {t("plugins.restart.afterJobs")}
          </Button>
          <Button size="sm" variant="primary" onClick={() => restartActions.request("now")}>
            {t("plugins.restart.now")}
          </Button>
        </>
      )}
    </section>
  );
}
