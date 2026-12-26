import type { SegmentedChoiceProps, SettingRowProps } from "@fdash-app/ui-kit";
import type { SettingStanding, SettingsTarget } from "@fdash-app/web-core";
import type { TFunction } from "i18next";

/** Whose values the window shows and changes (ADR-0053): those for every device, or those for the phone. */
export interface SettingsScope {
  readonly target: SettingsTarget;
  readonly show: (target: SettingsTarget) => void;
}

const TARGETS: readonly SettingsTarget[] = ["everywhere", "phone"];

/** The switch between them. */
export function scopeChoice(t: TFunction, { target, show }: SettingsScope): SegmentedChoiceProps {
  return {
    label: t("settings.scope.label"),
    options: TARGETS.map((id) => ({ id, label: t(`settings.scope.${id}`) })),
    value: target,
    onSelect: (id) => {
      const chosen = TARGETS.find((one) => one === id);
      if (chosen !== undefined) show(chosen);
    },
  };
}

/** Where the state of saving a setting is kept: a change for the phone fails for itself. */
export const savingId = ({ target }: Pick<SettingsScope, "target">, id: string) => `${target} ${id}`;

/** What is said about something that differs: its mark, and what the other values have. */
export function differenceOf(
  t: TFunction,
  scope: SettingsScope,
  { changed, other }: Omit<SettingStanding<string>, "value">,
): Pick<SettingRowProps, "mark" | "note"> {
  const isOwn = changed && scope.target !== "everywhere";
  if (other === undefined) return {};
  const text = t(`settings.scope.has.${other.target}`, { value: other.value });
  return isOwn
    ? {
        mark: t(`settings.scope.${scope.target}`),
        note: { text, spoken: t("settings.scope.changed", { value: other.value }) },
      }
    : { note: { text, onSelect: () => scope.show(other.target) } };
}

/** The same for one setting, with the button that puts it back. */
export function rowDifference(
  t: TFunction,
  scope: SettingsScope,
  name: string,
  standing: Omit<SettingStanding<string>, "value">,
  onReset: () => void,
): Pick<SettingRowProps, "mark" | "note" | "reset"> {
  return {
    ...differenceOf(t, scope, standing),
    ...(standing.changed
      ? { reset: { label: t(`settings.scope.reset.${scope.target}`, { name }), onReset } }
      : {}),
  };
}
