import { Button } from "@fdash/ui-kit";
import { useTranslation } from "react-i18next";
import type { JobsModel } from "./layout-props.ts";

/**
 * "Clear finished" at the top of the jobs list of every layout (owner decision 2026-12-21): runs
 * `jobs.clearFinished`, which removes the done and cancelled jobs on the server; disabled while
 * there are none (failed jobs stay, they carry Retry).
 */
export function ClearFinishedButton({ jobs }: { readonly jobs: JobsModel }) {
  const { t } = useTranslation();
  return (
    <Button size="sm" disabled={!jobs.canClearFinished} onClick={() => jobs.run("jobs.clearFinished")}>
      {t("jobs.clearFinished")}
    </Button>
  );
}
