import { formatPathText, formatSegmentDisplay, type PlanDto } from "@fdash-app/contracts";
import { Button, DataTable, Dialog } from "@fdash-app/ui-kit";
import { type Platform, reportCells, reportTsv } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { ShownReport } from "../features/plugins/use-plugins.ts";
import type { useShellContext } from "../features/shell/use-shell-context.ts";
import type { PostMessage } from "../features/shell/use-status-messages.ts";
import { ViewerOverlay } from "./viewer-overlay.tsx";

/** One operation of a plan in words, paths in their text form. */
function operationText(t: TFunction, operation: PlanDto["operations"][number]): string {
  switch (operation.type) {
    case "mkdir":
    case "delete":
    case "writeFile":
      return t(`plugins.operation.${operation.type}`, { path: formatPathText(operation.path) });
    case "copy":
    case "move":
      return t(`plugins.operation.${operation.type}`, {
        from: formatPathText(operation.from),
        to: formatPathText(operation.to),
      });
    case "rename":
      return t("plugins.operation.rename", {
        path: formatPathText(operation.path),
        name: formatSegmentDisplay(operation.newName),
      });
    case "pluginOperation":
      return t("plugins.operation.pluginOperation", {
        operation: operation.operationId,
        plugin: operation.pluginId,
      });
  }
}

export interface PlanPreviewDialogProps {
  readonly plan: PlanDto;
  /** `true`: run the plan as a job; `false`: discard it. */
  readonly onDecide: (run: boolean) => void;
}

/** A plan a plugin proposed (brief 8.5): every operation listed; nothing changes until Run. */
export function PlanPreviewDialog({ plan, onDecide }: PlanPreviewDialogProps) {
  const { t } = useTranslation();
  const origin = plan.origin.kind === "plugin" ? plan.origin.pluginId : "fdash";
  return (
    <Dialog
      title={t("plugins.planTitle", { title: plan.title })}
      onClose={() => onDecide(false)}
      actions={
        <>
          <Button onClick={() => onDecide(false)}>{t("plugins.cancelPlan")}</Button>
          <Button variant="primary" data-autofocus onClick={() => onDecide(true)}>
            {t("plugins.confirmPlan")}
          </Button>
        </>
      }
    >
      <p className="m-0">{t("plugins.planBy", { plugin: origin })}</p>
      <ol
        aria-label={t("plugins.planOperations", { count: plan.operations.length })}
        className="m-0 grid gap-1 pl-5"
      >
        {plan.operations.map((operation, index) => (
          // Operations are listed in plan order, which never changes while the dialog is open.
          // biome-ignore lint/suspicious/noArrayIndexKey: the plan is fixed data.
          <li key={index} className="wrap-anywhere">
            {operationText(t, operation)}
          </li>
        ))}
      </ol>
    </Dialog>
  );
}

export interface ReportDialogProps {
  readonly shown: ShownReport;
  readonly copyText: (text: string) => Promise<boolean>;
  readonly onNotice: PostMessage;
  readonly onClose: () => void;
}

/** The report of a plugin task: a table of its rows, Copy puts it on the clipboard as TSV. */
export function ReportDialog({ shown, copyText, onNotice, onClose }: ReportDialogProps) {
  const { t } = useTranslation();
  const { report } = shown;
  const title = t("plugins.reportTitle", { title: report.title ?? shown.label });
  return (
    <Dialog
      title={title}
      onClose={onClose}
      className="w-(--fd-dialog-wide-width)"
      actions={
        <>
          <Button
            onClick={() =>
              void copyText(reportTsv(report)).then((copied) =>
                onNotice(
                  copied ? t("plugins.reportCopied") : t("plugins.copyFailed"),
                  copied ? "info" : "error",
                ),
              )
            }
          >
            {t("plugins.copyReport")}
          </Button>
          <Button variant="primary" data-autofocus onClick={onClose}>
            {t("plugins.close")}
          </Button>
        </>
      }
    >
      <DataTable
        label={title}
        columns={report.columns.map((column) => ({
          id: column.id,
          title: column.title,
          numeric: column.kind === "number",
        }))}
        rows={reportCells(report)}
      />
    </Dialog>
  );
}

export interface PluginDialogsProps {
  readonly shell: Pick<
    ReturnType<typeof useShellContext>,
    "plugins" | "viewers" | "registry" | "context" | "run" | "openFolder" | "runOnFile"
  >;
  readonly platform: Pick<Platform, "copyText" | "connectFrame">;
  readonly onNotice: PostMessage;
}

/**
 * What plugins show: an open viewer and the "Open with…" question, and above them the plan preview
 * or the report dialog of plugin commands and tasks (at most one of those is open).
 */
export function PluginDialogs({ shell, platform, onNotice }: PluginDialogsProps) {
  const { plugins } = shell;
  const context = shell.context();
  return (
    <>
      <ViewerOverlay
        viewers={shell.viewers}
        platform={platform}
        run={shell.run}
        isEnabled={(commandId) => shell.registry.isEnabled(commandId, context)}
        runOnFile={shell.runOnFile}
        openFolder={shell.openFolder}
        onNotice={onNotice}
      />
      {plugins.preview !== null ? (
        <PlanPreviewDialog plan={plugins.preview} onDecide={plugins.decide} />
      ) : null}
      {plugins.preview === null && plugins.report !== null ? (
        <ReportDialog
          shown={plugins.report}
          copyText={(text) => platform.copyText(text)}
          onNotice={onNotice}
          onClose={plugins.closeReport}
        />
      ) : null}
    </>
  );
}
