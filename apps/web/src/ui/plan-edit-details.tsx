import { type FileEditSummaryDto, formatPathText } from "@fdash-app/contracts";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../features/panel/format.ts";

export interface PlanEditDetailsProps {
  readonly edit: FileEditSummaryDto;
  /** The size of the new file, in bytes. */
  readonly newSize: number;
  readonly formats: Pick<Formatters, "size">;
}

/**
 * What the edit of a file changes and what that costs (ADR-0049). The changes are the plugin's word and shown as
 * such; everything else is what the core knows from the plan itself.
 */
export function PlanEditDetails({ edit, newSize, formats }: PlanEditDetailsProps) {
  const { t } = useTranslation();
  const none = t("plugins.edit.none");
  return (
    <div className="grid gap-1 pb-2 text-sm text-muted-fg wrap-anywhere">
      <span>{t(edit.changes.length === 0 ? "plugins.edit.saysNothing" : "plugins.edit.says")}</span>
      {edit.changes.map((change, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two changes may read the same, and none ever moves.
        <span key={index} className="border-l-2 border-border pl-2">
          {t("plugins.edit.change", {
            label: change.label,
            before: change.before ?? none,
            after: change.after ?? none,
          })}
        </span>
      ))}
      <span>
        {t("plugins.edit.size", {
          before: formats.size(edit.oldSize),
          after: formats.size(newSize),
          written: formats.size(edit.bytesToWrite),
          brought: formats.size(edit.newBytes),
        })}
      </span>
      {edit.takesFrom.length === 0 ? null : (
        <span className="text-fg">
          {t("plugins.edit.takesFrom", { files: edit.takesFrom.map(formatPathText).join(", ") })}
        </span>
      )}
      {(edit.hardLinks ?? 1) > 1 ? (
        <span className="text-fg">{t("plugins.edit.links", { count: edit.hardLinks })}</span>
      ) : null}
      {edit.keepsTime ? <span className="text-fg">{t("plugins.edit.keepsTime")}</span> : null}
    </div>
  );
}
