import { formatPathText } from "@fdash-app/contracts";
import { Button, DetailList, Modal } from "@fdash-app/ui-kit";
import { decideFileType, hasContentRules, type SelectionInfo } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { Formatters } from "../features/panel/format.ts";
import { useContentTypeOf } from "../features/plugins/use-content-types.ts";
import { useFileTypes } from "../features/plugins/use-file-types.ts";

export interface InfoSheetProps {
  readonly info: SelectionInfo;
  readonly formats: Formatters;
  readonly onClose: () => void;
}

/**
 * A file's type as Info shows it: a plugin's type with what told it (its content or its name),
 * "Detecting…" while the probe runs, `undefined` when no plugin names it (the core's kind shows).
 */
function fileTypeText(t: TFunction, decided: ReturnType<typeof decideFileType>): string | undefined {
  if (decided.pending) return t("info.typeDetecting");
  if (decided.fileType === undefined) return undefined;
  return decided.source === "content"
    ? t("info.typeByContent", { type: decided.fileType.title })
    : t("info.typeByName", { type: decided.fileType.title });
}

/**
 * Properties of the selection (the "Info" action, `selection.info`): one item's name, path, size,
 * date and type, or how many files and folders are selected and the files' total size, in a
 * `Modal` (a bottom sheet on touch, a dialog with a mouse). What it shows is computed by `selectionInfo` (web-core).
 */
export function InfoSheet({ info, formats, onClose }: InfoSheetProps) {
  const { t } = useTranslation();
  const fileTypes = useFileTypes();
  const one = info.kind === "one" ? info.item : undefined;
  // A file is probed with the `open` look (ADR-0034): a wrong extension shows.
  const probed = one?.kind === "file" && hasContentRules(fileTypes) ? one : undefined;
  const contentType = useContentTypeOf(probed);
  const rows: (readonly [string, string])[] = [];
  if (info.kind === "one") {
    const { item } = info;
    rows.push([t("info.name"), item.name], [t("info.path"), formatPathText(item.path)]);
    rows.push([
      t("info.type"),
      item.kind === "file"
        ? (fileTypeText(
            t,
            decideFileType(item.name, fileTypes, {
              ...(probed === undefined
                ? {}
                : {
                    probed:
                      contentType === undefined ? { state: "pending" } : { state: "known", id: contentType },
                  }),
            }),
          ) ?? t(`info.types.${item.type}`))
        : t(`info.types.${item.type}`),
    ]);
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
