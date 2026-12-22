import { Button } from "@fdash-app/ui-kit";
import type { ModuleHost } from "../web-module.ts";

/**
 * "Clear finished" on the jobs list's heading row of every layout (owner decision 2026-12-21):
 * runs `jobs.clearFinished`; disabled while no done or cancelled job is listed.
 */
export function ClearFinishedButton({ host }: { readonly host: ModuleHost }) {
  return (
    <Button
      size="sm"
      disabled={!host.commandState("jobs.clearFinished").enabled}
      onClick={() => host.run("jobs.clearFinished")}
    >
      {host.t("jobs.clearFinished")}
    </Button>
  );
}
