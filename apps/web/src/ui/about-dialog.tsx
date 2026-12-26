import { Button, Modal } from "@fdash-app/ui-kit";
import { useTranslation } from "react-i18next";
import { AboutContent, type AboutContentProps } from "./about-content.tsx";

/** About fdash (owner decision 2026-12-21), at the end of the app menu; the settings show the same as a page. */
export function AboutDialog({
  onClose,
  desktopVersion,
}: AboutContentProps & { readonly onClose: () => void }) {
  const { t } = useTranslation();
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
      <AboutContent desktopVersion={desktopVersion} />
    </Modal>
  );
}
