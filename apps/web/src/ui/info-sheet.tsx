import { formatPathText } from "@fdash/contracts";
import { Button, Dialog, DialogActions, Sheet, useInputDensity } from "@fdash/ui-kit";
import type { SelectionInfo } from "@fdash/web-core";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../features/panel/format.ts";

export interface InfoSheetProps {
  readonly info: SelectionInfo;
  readonly formats: Formatters;
  readonly onClose: () => void;
}

/**
 * Properties of the selection (the "Info" action, `selection.info`): one item's name, path, size,
 * date and type, or how many files and folders are selected and the files' total size. A bottom
 * sheet on touch, a dialog with a mouse. What it shows is computed by `selectionInfo` (web-core).
 */
export function InfoSheet({ info, formats, onClose }: InfoSheetProps) {
  const { t } = useTranslation();
  const coarse = useInputDensity() === "coarse";
  const rows: (readonly [string, string])[] = [];
  if (info.kind === "one") {
    const { item } = info;
    rows.push([t("info.name"), item.name], [t("info.path"), formatPathText(item.path)]);
    rows.push([t("info.type"), t(`info.types.${item.type}`)]);
    if (item.size !== undefined) rows.push([t("info.size"), formats.size(item.size)]);
    if (item.childCount !== undefined) {
      rows.push([
        t("info.items"),
        t("info.folderItems", { count: item.childCount, formatted: formats.count(item.childCount) }),
      ]);
    }
    if (item.kind !== "root") rows.push([t("info.modified"), formats.date(item.mtimeMs)]);
  } else if (info.kind === "many") {
    rows.push([
      t("info.items"),
      t("info.contents", { files: formats.count(info.files), folders: formats.count(info.folders) }),
    ]);
    rows.push([t("info.size"), formats.size(info.bytes)]);
    if (info.folder !== null) rows.push([t("info.path"), formatPathText(info.folder)]);
  }
  const content = (
    <>
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        {rows.map(([term, value]) => [
          <dt key={`${term}-t`} className="text-muted">
            {term}
          </dt>,
          <dd key={`${term}-d`} className="m-0 wrap-anywhere">
            {value}
          </dd>,
        ])}
      </dl>
      <DialogActions>
        <Button data-autofocus onClick={onClose}>
          {t("info.close")}
        </Button>
      </DialogActions>
    </>
  );
  return coarse ? (
    <Sheet title={t("info.title")} onClose={onClose}>
      {content}
    </Sheet>
  ) : (
    <Dialog title={t("info.title")} onClose={onClose}>
      {content}
    </Dialog>
  );
}
