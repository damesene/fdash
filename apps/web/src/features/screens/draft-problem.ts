import type { DraftProblem } from "@fdash-app/web-core";
import type { TFunction } from "i18next";

export function draftProblemText(t: TFunction, problem: DraftProblem): string {
  switch (problem.kind) {
    case "required":
      return t("screens.required");
    case "number":
      return t("screens.notNumber");
    case "min":
      return t("screens.least", { limit: problem.limit });
    case "max":
      return t("screens.most", { limit: problem.limit });
    case "long":
      return t("screens.tooLong", { limit: problem.limit });
  }
}
