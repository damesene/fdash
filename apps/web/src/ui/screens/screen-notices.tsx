import { Button, Notice } from "@fdash-app/ui-kit";
import type { ScreenNotice } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { draftProblemText } from "./draft-problem.ts";
import { useDrawing } from "./drawing.ts";

/** What fdash itself has to tell about the screen, until the user puts it away. */
export function ScreenNotices() {
  const { t } = useTranslation();
  const { view, session } = useDrawing();
  return view.notices.map((notice) => (
    <Notice
      key={`notice ${notice.n}`}
      tone="error"
      text={textOf(t, notice)}
      actions={<Button onClick={() => session()?.forget(notice.n)}>{t("screens.close")}</Button>}
    />
  ));
}

function textOf(t: TFunction, notice: ScreenNotice): string {
  if (notice.kind === "pasteCut") return t("screens.pasteCut", { taken: notice.taken, lines: notice.lines });
  const { label, text, problem } = notice;
  const lost = label === "" ? t("screens.notStored", { text }) : t("screens.notStoredIn", { label, text });
  return problem === undefined ? lost : `${lost} ${draftProblemText(t, problem)}`;
}
