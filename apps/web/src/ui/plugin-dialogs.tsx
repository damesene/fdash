import { formatPathText, formatSegmentDisplay, type PlanDto } from "@fdash-app/contracts";
import { Button, Checkbox, DataTable, FormError, LongList, Modal } from "@fdash-app/ui-kit";
import { editedBytes, editOf, linkedEdits, type Platform, reportCells, reportTsv } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../features/panel/format.ts";
import type { ShownPlan } from "../features/plugins/use-plan-preview.ts";
import type { ShownReport } from "../features/plugins/use-plugins.ts";
import type { useShellContext } from "../features/shell/use-shell-context.ts";
import type { PostMessage } from "../features/shell/use-status-messages.ts";
import { OpenWithDialog } from "./open-with-dialog.tsx";
import { PlanEditDetails } from "./plan-edit-details.tsx";
import { PluginFormDialog } from "./plugin-form-dialog.tsx";

/** One operation of a plan in words, paths in their text form. */
function operationText(t: TFunction, operation: PlanDto["operations"][number]): string {
  switch (operation.type) {
    case "writeFile":
      return t(operation.edit === undefined ? "plugins.operation.writeFile" : "plugins.operation.editFile", {
        path: formatPathText(operation.path),
      });
    case "mkdir":
    case "delete":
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
        from: operation.inputs.map(formatPathText).join(", "),
        to: operation.declaredOutputs.map(formatPathText).join(", "),
      });
  }
}

/** How long Run takes nothing in a preview that opened by itself: a press then was meant for something else. */
export const UNASKED_PAUSE_MS = 1000;

/** Whether Run waits, from the opening of a preview nobody asked for and again after every `press` meanwhile. */
function usePause(unasked: boolean): { readonly paused: boolean; readonly press: () => void } {
  const [paused, setPaused] = useState(unasked);
  const [presses, setPresses] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a press starts the pause again
  useEffect(() => {
    if (!paused) return undefined;
    const timer = setTimeout(() => setPaused(false), UNASKED_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [paused, presses]);
  return { paused, press: () => setPresses((count) => count + 1) };
}

export interface PlanPreviewDialogProps {
  readonly shown: ShownPlan;
  readonly formats: Pick<Formatters, "size">;
  /**
   * `true`: run the plan as a job without the operations at the indexes `excluded` (the core
   * validates the rest again); `false`: discard it.
   */
  readonly onDecide: (run: boolean, excluded: readonly number[]) => void;
}

/**
 * A plan a plugin proposed (brief 8.5, 8.6): every operation listed with a checkbox, all ticked except the edits
 * of files with other names (hard links), which such an edit would separate;
 * the user unticks wrong ones (a bad match of the movie organizer) and nothing changes until Run,
 * which needs at least one ticked operation. The dialog stays while the core answers Run and when it refuses
 * the plan, with the reason, so the user can tick again what the rest needs. One that opened by itself
 * (`unasked`) must be read first: neither a key nor a click that was on its way runs it.
 */
export function PlanPreviewDialog({ shown, formats, onDecide }: PlanPreviewDialogProps) {
  const { t } = useTranslation();
  const { plan, sending, refusal } = shown;
  const { paused, press } = usePause(shown.unasked === true);
  const [excluded, setExcluded] = useState<ReadonlySet<number>>(() => new Set(linkedEdits(plan)));
  const written = editedBytes(plan, excluded);
  const origin = plan.origin.kind === "plugin" ? plan.origin.pluginId : "fdash";
  const total = plan.operations.length;
  const chosen = total - excluded.size;
  const toggle = (index: number, checked: boolean) =>
    setExcluded((current) => {
      const next = new Set(current);
      if (checked) next.delete(index);
      else next.add(index);
      return next;
    });
  return (
    <Modal
      title={t("plugins.planTitle", { title: plan.title })}
      onClose={() => onDecide(false, [])}
      unasked={shown.unasked === true}
      actions={
        <>
          <Button onClick={() => onDecide(false, [])}>{t("plugins.cancelPlan")}</Button>
          <Button
            variant="primary"
            data-autofocus
            disabled={chosen === 0}
            // Not `disabled`: the button keeps the focus for another try.
            aria-disabled={sending || paused}
            onClick={(event) => {
              if (paused) return press();
              // Enter on a checkbox runs it too, and a checkbox disabled meanwhile would lose the focus.
              event.currentTarget.focus();
              onDecide(
                true,
                [...excluded].sort((a, b) => a - b),
              );
            }}
          >
            {t("plugins.confirmPlan")}
          </Button>
        </>
      }
    >
      <p className="m-0">{t("plugins.planBy", { plugin: origin })}</p>
      {written === 0 ? null : (
        <p className="m-0">{t("plugins.planWrites", { size: formats.size(written) })}</p>
      )}
      <LongList
        label={t("plugins.planOperations", { count: total })}
        count={total}
        renderItem={(index) => {
          const operation = plan.operations[index];
          const edit = editOf(operation);
          return operation === undefined ? null : (
            <Checkbox
              label={operationText(t, operation)}
              {...(operation.type === "writeFile" && edit !== undefined
                ? {
                    description: <PlanEditDetails edit={edit} newSize={operation.size} formats={formats} />,
                  }
                : {})}
              checked={!excluded.has(index)}
              // The core has the ticks already.
              disabled={sending}
              onCheckedChange={(checked) => toggle(index, checked)}
            />
          );
        }}
      />
      {chosen < total || refusal !== null ? (
        // In view however far the operations are scrolled.
        <div className="sticky -bottom-1 grid gap-1 bg-surface py-1">
          {chosen < total ? (
            <p role="status" className="m-0 text-muted-fg">
              {t("plugins.planChosen", { chosen, total })}
            </p>
          ) : null}
          {refusal === null ? null : <FormError>{refusal}</FormError>}
        </div>
      ) : null}
    </Modal>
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
    <Modal
      title={title}
      onClose={onClose}
      wide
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
    </Modal>
  );
}

export interface PluginDialogsProps {
  readonly shell: Pick<ReturnType<typeof useShellContext>, "plugins" | "viewers">;
  readonly platform: Pick<Platform, "copyText">;
  readonly formats: Pick<Formatters, "size">;
  readonly onNotice: PostMessage;
}

/**
 * What plugins ask and tell: the "Open with…" question, and above it the form, the plan preview or
 * the report of plugin commands and tasks (of the last two at most one is open).
 */
export function PluginDialogs({ shell, platform, formats, onNotice }: PluginDialogsProps) {
  const { plugins, viewers } = shell;
  return (
    <>
      {viewers.question === null ? null : (
        <OpenWithDialog
          question={viewers.question}
          onChoose={viewers.choose}
          onDownload={viewers.download}
          onClose={viewers.dismissQuestion}
        />
      )}
      {plugins.form !== null ? (
        <PluginFormDialog
          key={plugins.form.form.id}
          shown={plugins.form}
          onOutcome={plugins.formAnswered}
          onFailed={plugins.formFailed}
          onClose={plugins.closeForm}
        />
      ) : null}
      {plugins.preview !== null ? (
        <PlanPreviewDialog
          key={plugins.preview.plan.id}
          shown={plugins.preview}
          formats={formats}
          onDecide={plugins.decide}
        />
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
