import {
  DEFAULT_ACTION_BAR_ORDER,
  decodeActionBarOrder,
  type StoredUserSettings,
  sameActionBarOrder,
  valuesIn,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { ActionBarPageProps } from "./action-bar-page.tsx";
import { differenceOf, type SettingsScope } from "./scope.ts";

/** The action bar in the values shown, and whether the other ones have another. */
export function actionBarIn(
  t: TFunction,
  stored: StoredUserSettings,
  scope: SettingsScope,
): Pick<ActionBarPageProps, "order" | "changed" | "difference" | "resetText"> {
  const order = decodeActionBarOrder(valuesIn(stored, scope.target).actionBar);
  const phoneHasOwn = stored.sets.phone.actionBar !== undefined;
  const isEverywhere = scope.target === "everywhere";
  const changed = isEverywhere ? !sameActionBarOrder(order, DEFAULT_ACTION_BAR_ORDER) : phoneHasOwn;
  const other = {
    target: isEverywhere ? "phone" : "everywhere",
    value: t("settings.scope.anotherOrder"),
  } as const;
  return {
    order,
    changed,
    difference: differenceOf(t, scope, { changed, ...(phoneHasOwn ? { other } : {}) }),
    resetText: t(isEverywhere ? "actionBarSettings.reset" : "settings.scope.asEverywhere"),
  };
}
