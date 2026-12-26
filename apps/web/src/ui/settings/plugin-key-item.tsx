import { Button, Icon, Input, SettingRow, type TextRange } from "@fdash-app/ui-kit";
import type { PluginKeyRow } from "@fdash-app/web-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { SaveProblem } from "./use-settings-saver.ts";

export interface PluginKeyItemProps {
  readonly row: PluginKeyRow;
  readonly found: TextRange | undefined;
  readonly problem: SaveProblem | undefined;
  /** Stores a new key, or removes it (`null`); `done` once the core has it. */
  readonly onChange: (value: string | null, done: () => void) => void;
}

/** A key of a plugin: whether one is stored, and buttons that replace or remove it. It has a Save of its own. */
export function PluginKeyItem({ row, found, problem, onChange }: PluginKeyItemProps) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState<string | null>(null);
  const close = () => setTyped(null);
  const save = () => {
    if (typed !== null && typed !== "") onChange(typed, close);
  };
  return (
    <SettingRow
      label={row.label}
      found={found}
      description={row.description ?? t("pluginSettings.keyHelp")}
      controls="several"
      problem={
        problem === undefined
          ? undefined
          : {
              text: problem.text,
              ...(problem.retry === undefined
                ? {}
                : { retry: { label: t("settings.retry"), onRetry: problem.retry } }),
            }
      }
      below={
        typed === null ? null : (
          <div className="flex gap-2 pb-2">
            <Input
              ref={(field) => field?.focus()}
              type="password"
              autoComplete="new-password"
              aria-label={t("pluginSettings.keyValue", { label: row.label })}
              className="min-w-0 flex-1"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) save();
              }}
            />
            <Button variant="primary" disabled={typed === ""} onClick={save}>
              {t("pluginSettings.save")}
            </Button>
            <Button onClick={close}>{t("pluginSettings.cancel")}</Button>
          </div>
        )
      }
    >
      <span className="flex items-center gap-1 text-sm text-muted-fg">
        {row.stored ? <Icon name="done" className="size-(--fd-icon-size)" /> : null}
        {t(row.stored ? "pluginSettings.keyStored" : "pluginSettings.keyMissing")}
      </span>
      <Button aria-expanded={typed !== null} onClick={() => setTyped(typed === null ? "" : null)}>
        {t(row.stored ? "pluginSettings.keyReplace" : "pluginSettings.keySet")}
      </Button>
      {row.stored ? (
        <Button onClick={() => onChange(null, close)}>{t("pluginSettings.keyRemove")}</Button>
      ) : null}
    </SettingRow>
  );
}
