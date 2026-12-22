import type { TFunction } from "i18next";
import { errorText } from "../errors/error-text.ts";
import type { ActionError } from "./use-file-actions.ts";

/** Why a file action could not go on, in the user's language (its dialog or its inline editor). */
export function actionErrorText(t: TFunction, error: ActionError): string {
  if (error.kind === "core") return errorText(t, error.error);
  if (error.kind === "targetNotFolder") return t("fileActions.targetNotFolder", { path: error.path });
  return t("fileActions.sameFolder");
}
