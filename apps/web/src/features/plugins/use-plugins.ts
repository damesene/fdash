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
    (pluginId: string, result: PluginCommandResultDto) => {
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
          showPlan(result.plan);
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
          setForm({ pluginId, form: result.form });
          return;
      }
    },
    [t, setNotice, openFolder, queryClient, showPlan],
  );

  const invoke = useCallback(
    (call: PluginCall) => {
      void client
        .invokePluginCommand({
          params: { id: call.pluginId, commandId: call.commandId },
          body: { ...call.request, pointer },
        })
        .then((result) => (result.ok ? outcome(call.pluginId, result.value) : failed(result.error)));
    },
    [client, pointer, outcome, failed],
  );

  const showReport = useCallback(
    (jobId: string, label: string) =>
      void client.getJobReport({ params: { id: jobId } }).then((result) => {
        if (result.ok) setReport({ label, report: result.value });
        else failed(result.error);
      }),
    [client, failed],
  );

  /** Shows a waiting plan; `pageTaskId`: the job of the page's task that proposed it (ADR-0045). */
  const reviewPlan = useCallback(
    (planId: string, pageTaskId?: string): Promise<void> =>
      client
        .getPlan({ params: { id: planId } })
        .then((result) => (result.ok ? showPlan(result.value, pageTaskId) : failed(result.error))),
    [client, failed, showPlan],
  );

  return {
    /** The installed plugins (their viewers and file types too); empty until they are known. */
    list: query.data ?? NO_PLUGINS,
    loaded: query.data !== undefined,
    menuCommandIds: useMemo(() => pluginMenuCommandIds(commands), [commands]),
    invoke,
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
        outcome(pluginId, result);
      },
      [outcome],
    ),
    formFailed: failed,
    closeForm: useCallback(() => setForm(null), []),
    reviewPlan,
  };
}
