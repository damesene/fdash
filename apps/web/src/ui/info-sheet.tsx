import { formatPathText } from "@fdash-app/contracts";
import { Button, DetailList, Modal } from "@fdash-app/ui-kit";
import { resolveFileType, type SelectionInfo } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../features/panel/format.ts";
import { useFileTypes } from "../features/plugins/use-file-types.ts";

export interface InfoSheetProps {
  readonly info: SelectionInfo;
  readonly formats: Formatters;
  readonly onClose: () => void;
}

/**
 * Properties of the selection (the "Info" action, `selection.info`): one item's name, path, size,
 * date and type, or how many files and folders are selected and the files' total size, in a
 * `Modal` (a bottom sheet on touch, a dialog with a mouse). What it shows is computed by `selectionInfo` (web-core).
 */
export function InfoSheet({ info, formats, onClose }: InfoSheetProps) {
  const { t } = useTranslation();
  const fileTypes = useFileTypes();
  const rows: (readonly [string, string])[] = [];
  if (info.kind === "one") {
    const { item } = info;
    rows.push([t("info.name"), item.name], [t("info.path"), formatPathText(item.path)]);
    // A file's type is the one a plugin declares (its title, OQ-7), else the core's kind.
    const fileType = item.kind === "file" ? resolveFileType(item.name, fileTypes) : undefined;
    rows.push([t("info.type"), fileType?.title ?? t(`info.types.${item.type}`)]);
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
  return (
    <Modal
      title={t("info.title")}
      onClose={onClose}
      actions={
        <Button data-autofocus onClick={onClose}>
          {t("info.close")}
        </Button>
      }
    >
      <DetailList items={rows} />
    </Modal>
  );
}
