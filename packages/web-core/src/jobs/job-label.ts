/**
 * A job's label in words (owner decision 2026-12-21): the core sends what a job does as data
 * (`JobLabelDto`), and this is the one place that turns it into text, in two forms:
 *
 * - short, for chips and the first line of a jobs list row: "Copy · a.txt", "Copy · a.txt, b.txt",
 *   "Copy · 12 items", "Move · Movies", "Delete · 3 items", "Upload · photos", "Unpack backup.zip",
 *   "Download · photos.zip";
 * - long, for accessible names, details lines and status messages: `Copy "a.txt" to /work/dst`,
 *   `Delete 3 items`. A job without a target yet (a waiting clipboard draft) says its short form.
 *
 * Words come from the app's translations through `translate` (keys under `jobLabel.`), so web-core
 * stays free of i18n libraries; names and paths are inserted as they display.
 */
import {
  formatPathText,
  formatSegmentDisplay,
  type JobLabelDto,
  type JobLabelItemsDto,
} from "@fdash-app/contracts";

/** Translates a key with its values (i18next's `t` in the app); `count` selects the plural. */
export type Translate = (key: string, values?: Readonly<Record<string, string | number>>) => string;

/** The short form: what a chip shows. */
export function jobLabelShort(label: JobLabelDto, translate: Translate): string {
  switch (label.kind) {
    case "copy":
    case "move":
    case "delete":
    case "rename":
    case "newFolder":
    case "upload":
      return translate(`jobLabel.short.${label.kind}`, { what: shortItems(label.items, translate) });
    case "download":
      return translate("jobLabel.short.download", { what: formatSegmentDisplay(label.fileName) });
    case "plugin":
      return label.items === undefined
        ? label.title
        : translate("jobLabel.short.plugin", {
            title: label.title,
            what: shortItems(label.items, translate),
          });
    case "text":
      return label.text;
  }
}

/** The long form: the job's accessible name and how messages name it. */
export function jobLabelLong(label: JobLabelDto, translate: Translate): string {
  switch (label.kind) {
    case "upload":
      return translate("jobLabel.long.upload", {
        what: longItems(label.items, translate),
        target: formatPathText(label.target),
      });
    case "copy":
    case "move":
      return label.target === undefined
        ? jobLabelShort(label, translate)
        : translate(`jobLabel.long.${label.kind}`, {
            what: longItems(label.items, translate),
            target: formatPathText(label.target),
          });
    case "delete":
      return translate("jobLabel.long.delete", { what: longItems(label.items, translate) });
    case "download":
      return translate("jobLabel.long.download", {
        what: longItems(label.items, translate),
        fileName: formatSegmentDisplay(label.fileName),
      });
    case "rename":
      return translate("jobLabel.long.rename", {
        what: longItems(label.items, translate),
        newName: formatSegmentDisplay(label.newName),
      });
    case "newFolder":
      return translate("jobLabel.long.newFolder", {
        count: label.items.count,
        what: longItems(label.items, translate),
        target: formatPathText(label.target),
      });
    case "plugin":
    case "text":
      return jobLabelShort(label, translate);
  }
}

/** Every name when the label carries them all ("a.txt, b.txt"), else how many ("12 items"). */
function shortItems(items: JobLabelItemsDto, translate: Translate): string {
  return allNamed(items)
    ? items.names.map(formatSegmentDisplay).join(", ")
    : translate("jobLabel.items", { count: items.count });
}

/** The one item's name in quotes (`"a.txt"`), else how many items. */
function longItems(items: JobLabelItemsDto, translate: Translate): string {
  const [only] = items.names;
  return items.count === 1 && only !== undefined
    ? translate("jobLabel.quoted", { name: formatSegmentDisplay(only) })
    : translate("jobLabel.items", { count: items.count });
}

function allNamed(items: JobLabelItemsDto): boolean {
  return items.count > 0 && items.names.length === items.count;
}
