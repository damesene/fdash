import { InfoCard } from "@fdash-app/ui-kit";
import type { DownloadFormat } from "@fdash-app/web-core";
import type { TFunction } from "i18next";

export interface DownloadFormatsCardProps {
  readonly t: TFunction;
  /** The formats the enabled plugins offer, the user's default first (`downloadFormats`). */
  readonly formats: readonly DownloadFormat[];
}

/**
 * The download formats on the "File types" page (OQ-11), read only: each format with its plugin,
 * the extension of the file it makes and which one Download uses. Nothing while no plugin offers
 * one.
 */
export function DownloadFormatsCard({ t, formats }: DownloadFormatsCardProps) {
  if (formats.length === 0) return null;
  return (
    <ul aria-label={t("folderDownload.formats")} className="m-0 list-none p-0">
      <InfoCard
        title={t("folderDownload.formats")}
        items={formats.map((format, index) => [
          t("folderDownload.format", { label: format.label, plugin: format.pluginName }),
          index === 0 ? t("folderDownload.formatDefault", { extension: format.extension }) : format.extension,
        ])}
      />
    </ul>
  );
}
