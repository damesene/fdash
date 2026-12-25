import type { JobReportDto, PluginCommandResultDto, PluginDto, VfsPathDto } from "@fdash-app/contracts";
import {
  type CommandRegistry,
  type CoreClientError,
  newlyAutoDisabled,
  type PluginCall,
  pluginCommands,
  pluginMenuCommandIds,
} from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppContext } from "../../ui/app-shell-parts.ts";
import { useCoreClient } from "../core-client-context.tsx";
import { errorText } from "../errors/error-text.ts";
import { jobName } from "../jobs/job-label-text.ts";
import { rememberJob, rememberStarted } from "../jobs/use-jobs.ts";
import type { PostMessage } from "../shell/use-status-messages.ts";
import { usePlanPreview } from "./use-plan-preview.ts";
import type { OpenPluginForm } from "./use-plugin-form.ts";
import { usePluginList } from "./use-plugin-list.ts";

const NO_PLUGINS: readonly PluginDto[] = [];

/** A report shown in the report dialog, with the job it belongs to. */
export interface ShownReport {
  readonly label: string;
  readonly report: JobReportDto;
}

export interface PluginDeps {
  readonly t: TFunction;
  readonly registry: CommandRegistry<AppContext>;
  readonly setNotice: PostMessage;
  readonly openFolder: (path: VfsPathDto) => void;
  /** The pointer the user has (`fine` or `coarse`), passed to the plugin as its command context. */
  readonly pointer: string;
}

/** How the user came to what a command leads to. */
interface AskedBy {
  /** A page ran the command, not a press in fdash. */
  readonly unasked: boolean;
  /** Whether a dialog may open for it now; without it, always. */
  readonly mayOpen?: () => boolean;
}

const BY_USER: AskedBy = { unasked: false };

/**
 * The plugins' commands and what they lead to (M5, brief 8.5 and 8.6): the enabled plugins' commands
 * in the registry and the menus, running one in the core, and the form, the plan preview and the
 * report the outcome may bring. A plan is never run before the user confirms it.
 */
export function usePlugins(deps: PluginDeps) {
  const { t, registry, setNotice, openFolder, pointer } = deps;
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const query = usePluginList();
  const commands = useMemo(() => pluginCommands(query.data ?? []), [query.data]);
  // Brief 8.10: a plugin the core disabled after repeated crashes is announced once.
  const known = useRef<readonly PluginDto[] | undefined>(undefined);
  useEffect(() => {
    if (query.data === undefined) return;
    for (const plugin of newlyAutoDisabled(known.current, query.data)) {
      setNotice(t("plugins.autoDisabled", { name: plugin.name }), "error");
    }
    known.current = query.data;
  }, [query.data, setNotice, t]);
  useEffect(() => {
    const unregister = commands.map((command) => registry.register(command));
    return () => {
      for (const remove of unregister) remove();
    };
  }, [commands, registry]);
  const { preview, showPlan, decide } = usePlanPreview(t, setNotice);
  const [report, setReport] = useState<ShownReport | null>(null);
  const [form, setForm] = useState<OpenPluginForm | null>(null);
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
          rememberJob(queryClient, result.job);
          setNotice(t("plugins.draftCreated", { label: jobName(t, result.job.label) }));
          return;
        case "openPath":
          openFolder(result.path);
          return;
        case "form":
          setForm({ pluginId, form: result.form, unasked });
          return;
      }
    },
    [client, t, setNotice, openFolder, queryClient, showPlan],
  );

  const runCommand = useCallback(
    (call: PluginCall, by: AskedBy) => {
      void client
        .invokePluginCommand({
          params: { id: call.pluginId, commandId: call.commandId },
          body: { ...call.request, pointer },
        })
        .then((result) => (result.ok ? outcome(call.pluginId, result.value, by) : failed(result.error)));
    },
    [client, pointer, outcome, failed],
  );
  const invoke = useCallback((call: PluginCall) => runCommand(call, BY_USER), [runCommand]);
  const invokeForPage = useCallback(
    (call: PluginCall, mayOpen: () => boolean) => runCommand(call, { unasked: true, mayOpen }),
    [runCommand],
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
    async (planId: string, pageTaskId?: string, mayOpen?: () => boolean): Promise<boolean> => {
      const result = await client.getPlan({ params: { id: planId } });
      if (!result.ok) {
        failed(result.error);
        return false;
      }
      if (mayOpen !== undefined && !mayOpen()) return false;
      return showPlan(result.value, { pageTaskId, unasked: mayOpen !== undefined });
    },
    [client, failed, showPlan],
  );

  return {
    /** The installed plugins (their viewers and file types too); empty until they are known. */
    list: query.data ?? NO_PLUGINS,
    loaded: query.data !== undefined,
    menuCommandIds: useMemo(() => pluginMenuCommandIds(commands), [commands]),
    invoke,
    /**
     * Runs a command a plugin's page asked for: no dialog it leads to was asked for by a press in fdash. Its
     * plan or form is discarded with a notice unless `mayOpen` holds when it comes.
     */
    invokeForPage,
    preview,
    decide,
    report,
    showReport,
    closeReport: useCallback(() => setReport(null), []),
    /** The form a plugin command opened, until it is answered or closed. */
    form,
    /** The command that answered a form led here (it may open another form). */
    formAnswered: useCallback(
      (pluginId: string, result: PluginCommandResultDto) => {
        setForm(null);
        outcome(pluginId, result, { unasked: form?.unasked === true });
      },
      [outcome, form],
    ),
    formFailed: failed,
    closeForm: useCallback(() => setForm(null), []),
    reviewPlan,
  };
}
