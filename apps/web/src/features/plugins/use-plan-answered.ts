import type { JobDto } from "@fdash-app/contracts";
import { planAnswered } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useEffect, useRef } from "react";
import type { PostMessage } from "../shell/use-status-messages.ts";
import type { PluginOutcomes } from "./use-plugin-outcomes.ts";

/** Closes the preview of a plan that was started or discarded in another window, and tells the user. */
export function usePlanAnswered(options: {
  readonly t: TFunction;
  readonly jobs: readonly JobDto[];
  readonly plugins: Pick<PluginOutcomes, "preview" | "dropPlan">;
  readonly post: PostMessage;
}): void {
  const { t, jobs, plugins, post } = options;
  const { preview, dropPlan } = plugins;
  /** The list that came before, as only a job that was there can be gone. */
  const before = useRef(jobs);
  useEffect(() => {
    const known = before.current;
    before.current = jobs;
    // This window started it, and hears of that from the core.
    if (preview === null || preview.sending) return;
    const { id, title } = preview.plan;
    const answer = planAnswered(known, jobs, id);
    if (answer === undefined) return;
    dropPlan(id);
    post(
      t(answer === "started" ? "plugins.planStartedElsewhere" : "plugins.planDiscardedElsewhere", { title }),
    );
  }, [t, jobs, preview, dropPlan, post]);
}
