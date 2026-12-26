import { Button, Notice } from "@fdash-app/ui-kit";
import { useTranslation } from "react-i18next";
import { newsText } from "../../features/screens/news-text.ts";
import { useDrawing } from "./drawing.ts";

/** What fdash itself has to tell about the screen, until the user puts it away. */
export function ScreenNotices() {
  const { t } = useTranslation();
  const { view, session } = useDrawing();
  return view.notices.map((notice) => (
    <Notice
      key={`notice ${notice.n}`}
      tone="error"
      text={newsText(t, notice)}
      actions={<Button onClick={() => session()?.forget(notice.n)}>{t("screens.close")}</Button>}
    />
  ));
}
