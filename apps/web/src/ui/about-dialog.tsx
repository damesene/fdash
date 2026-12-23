import { Button, DetailList, ExternalLink, Modal } from "@fdash-app/ui-kit";
import { useTranslation } from "react-i18next";
import { AUTHOR, SOURCE_URL, useAboutVersions } from "../features/about/use-about.ts";

/**
 * About fdash (owner decision 2026-12-21), at the end of the app menu: the author, the source code
 * (also the AGPL source offer, ADR-0030), the licence and the versions running: the desktop app's
 * when the UI runs in it, the core's, the web app's when it differs, and the API's.
 */
export function AboutDialog({
  onClose,
  desktopVersion,
}: {
  readonly onClose: () => void;
  /** The desktop app's version (`Platform.desktopVersion`), absent in a browser. */
  readonly desktopVersion?: string | undefined;
}) {
  const { t } = useTranslation();
  const versions = useAboutVersions();
  const core = versions.core ?? t("about.unknown");
  const rows: (readonly [string, string])[] = [[t("about.author"), AUTHOR]];
  // In the desktop app both release lines are named (decisions-log 2026-12-21): the app's and the core's it embeds.
  if (desktopVersion === undefined) rows.push([t("about.core"), core]);
  else rows.push([t("about.desktop"), desktopVersion], [t("about.embeddedCore"), core]);
  if (versions.core !== undefined && versions.web !== versions.core)
    rows.push([t("about.web"), versions.web]);
  rows.push([t("about.api"), versions.api], [t("about.license"), "AGPL-3.0-or-later"]);
  return (
    <Modal
      title={t("about.title")}
      onClose={onClose}
      actions={
        <Button data-autofocus onClick={onClose}>
          {t("about.close")}
        </Button>
      }
    >
      <p className="mb-3">{t("about.tagline")}</p>
      <DetailList items={rows} />
      <p className="mt-3">
        {t("about.source")} <ExternalLink href={SOURCE_URL} text={SOURCE_URL.replace("https://", "")} />
      </p>
    </Modal>
  );
}
