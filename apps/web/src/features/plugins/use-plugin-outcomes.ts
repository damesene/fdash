import type { JobReportDto, PluginCommandResultDto, VfsPathDto } from "@fdash-app/contracts";
import { type CoreClientError, OpenDialogs, type PluginCall } from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useCallback, useState } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import { errorText } from "../errors/error-text.ts";
import { jobName } from "../jobs/job-label-text.ts";
import { rememberJob, rememberStarted } from "../jobs/use-jobs.ts";
import { schedule } from "../schedule.ts";
import type { PostMessage } from "../shell/use-status-messages.ts";
import { usePlanPreview } from "./use-plan-preview.ts";
import type { OpenPluginForm } from "./use-plugin-form.ts";

/** A report shown in the report dialog, with the job it belongs to. */
export interface ShownReport {
  readonly label: string;
  readonly report: JobReportDto;
}

export interface PluginOutcomeDeps {
  readonly t: TFunction;
  readonly setNotice: PostMessage;
  readonly openFolder: (path: VfsPathDto) => void;
  /** The pointer the user has (`fine` or `coarse`), passed to the plugin as its command context. */
  readonly pointer: string;
  /** A command or a plan led to a job; `taskId`: the page's task that proposed the plan. */
  readonly onJobStarted: (jobId: string, taskId?: string) => void;
}

export type PluginOutcomes = ReturnType<typeof usePluginOutcomes>;

/** How the user came to what a command leads to. */
interface AskedBy {
  /** A page ran the command, not a press in fdash. */
  readonly unasked: boolean;
  /** Whether a dialog may open for it now; without it, always. */
  readonly mayOpen?: () => boolean;
}

const BY_USER: AskedBy = { unasked: false };

/**
 * What the plugins' commands and tasks lead to, in every window (M5, brief 8.5 and 8.6): running a command in the core, and the
 * form, the plan preview and the report the outcome may bring. A plan is never run before the user confirms it.
 */
export function usePluginOutcomes(deps: PluginOutcomeDeps) {
  const { t, setNotice, openFolder, pointer, onJobStarted } = deps;
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const [openDialogs] = useState(() => new OpenDialogs(schedule));
  const { preview, showPlan, decide, dropPlan } = usePlanPreview(t, setNotice, onJobStarted, openDialogs);
  const [report, setReport] = useState<ShownReport | null>(null);
  const [form, setForm] = useState<OpenPluginForm | null>(null);
  const putForm = useCallback(
    (next: OpenPluginForm | null) => {
      openDialogs.set("form", next !== null);
      setForm(next);
    },
    [openDialogs],
  );
  const failed = useCallback(
    (error: CoreClientError) => setNotice(t("plugins.failed", { message: errorText(t, error) }), "error"),
    [t, setNotice],
  );

  const outcome = useCallback(
    (pluginId: string, result: PluginCommandResultDto, { unasked, mayOpen }: AskedBy) => {
      if ((result.type === "plan" || result.type === "form") && mayOpen?.() === false) {
        const { id, title } = result.type === "plan" ? result.plan : result.form;
        if (result.type === "plan") void client.discardPlan({ params: { id } });
        else void client.cancelPluginForm({ params: { id: pluginId, formId: id } });
        setNotice(t("plugins.pageLeft", { title }), "error");
        return;
      }
      switch (result.type) {
        case "none":
          return;
        case "message":
          setNotice(result.text);
          return;
        case "task":
          onJobStarted(result.job.id);
          rememberStarted(queryClient, result.job, () =>
            setNotice(t("plugins.taskStarted", { label: jobName(t, result.job.label) })),
          );
          return;
        case "plan":
          if (showPlan(result.plan, { unasked })) return;
          // No job's card keeps it, so it ends here.
          void client.discardPlan({ params: { id: result.plan.id } });
          setNotice(t("plugins.planDiscarded", { title: result.plan.title }), "error");
          return;
        case "draft":
          // A job waiting for Start (ADR-0027): its chip shows on the jobs bar.
          onJobStarted(result.job.id);
          rememberJob(queryClient, result.job);
          setNotice(t("plugins.draftCreated", { label: jobName(t, result.job.label) }));
          return;
        case "openPath":
          openFolder(result.path);
          return;
        case "form":
          putForm({ pluginId, form: result.form, unasked });
          return;
      }
    },
    [client, t, setNotice, openFolder, onJobStarted, putForm, queryClient, showPlan],
  );

  const runCommand = useCallback(
    (call: PluginCall, by: AskedBy) =>
      client
        .invokePluginCommand({
          params: { id: call.pluginId, commandId: call.commandId },
          body: { ...call.request, pointer },
        })
        .then((result) => (result.ok ? outcome(call.pluginId, result.value, by) : failed(result.error))),
    [client, pointer, outcome, failed],
  );
  const invoke = useCallback((call: PluginCall) => void runCommand(call, BY_USER), [runCommand]);
  const invokeForPage = useCallback(
    (call: PluginCall, mayOpen: () => boolean) =>
      void openDialogs.during(runCommand(call, { unasked: true, mayOpen })),
    [runCommand, openDialogs],
  );

  const showReport = useCallback(
    (jobId: string, label: string) =>
      void client.getJobReport({ params: { id: jobId } }).then((result) => {
        if (result.ok) setReport({ label, report: result.value });
        else failed(result.error);
      }),
    [client, failed],
  );

  /**
   * Shows a waiting plan and answers whether it did; `pageTaskId`: the job of the page's task that proposed it
   * (ADR-0045). With `mayOpen` it opens by itself, if that still holds when the plan is here.
   */
  const reviewPlan = useCallback(
    (planId: string, pageTaskId?: string, mayOpen?: () => boolean): Promise<boolean> => {
      const review = async () => {
        const result = await client.getPlan({ params: { id: planId } });
        if (!result.ok) {
          failed(result.error);
          return false;
        }
        if (mayOpen !== undefined && !mayOpen()) return false;
        return showPlan(result.value, { pageTaskId, unasked: mayOpen !== undefined });
      };
      return openDialogs.during(review());
    },
    [client, failed, openDialogs, showPlan],
  );

  return {
    invoke,
    /**
     * Runs a command a plugin's page asked for: no dialog it leads to was asked for by a press in fdash. Its
     * plan or form is discarded with a notice unless `mayOpen` holds when it comes.
     */
    invokeForPage,
    preview,
    decide,
    dropPlan,
    /** What the plugins ask now, for a tab that is to leave the window. */
    openDialogs,
    report,
    showReport,
    closeReport: useCallback(() => setReport(null), []),
    /** The form a plugin command opened, until it is answered or closed. */
    form,
    /** The command that answered a form led here (it may open another form). */
    formAnswered: useCallback(
      (pluginId: string, result: PluginCommandResultDto) => {
        const { unasked = false } = form ?? {};
        // In this order no tab leaves between two dialogs.
        openDialogs.set("answer", true);
        putForm(null);
        outcome(pluginId, result, { unasked });
        openDialogs.set("answer", false);
      },
      [outcome, form, openDialogs, putForm],
    ),
    formFailed: failed,
    closeForm: useCallback(() => putForm(null), [putForm]),
    reviewPlan,
  };
}
