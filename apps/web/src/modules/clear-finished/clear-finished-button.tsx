import { Button } from "@fdash-app/ui-kit";
import { commandItem } from "../command-items.ts";
import type { ModuleHost } from "../web-module.ts";

/**
 * "Clear finished" on the jobs list's heading row of every layout (owner decision 2026-12-21):
 * runs `jobs.clearFinished`; disabled while no done or cancelled job is listed.
 */
export function ClearFinishedButton({ host }: { readonly host: ModuleHost }) {
  const item = commandItem(host, "jobs.clearFinished", { label: host.t("jobs.clearFinished") });
  return (
    <Button size="sm" disabled={item.disabled} onClick={() => host.run(item.id)}>
      {item.label}
    </Button>
  );
}
