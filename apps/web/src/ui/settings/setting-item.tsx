import { Button, Checkbox, Icon, Select, SettingRow, Switch, type TextRange } from "@fdash-app/ui-kit";
import type { SettingRowModel, SettingText, SettingValue } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { TypedSetting } from "./typed-setting.tsx";
import type { SaveProblem } from "./use-settings-saver.ts";

/** A folder in words and how to choose another. */
export interface FolderAccess {
  readonly labelOf: (value: SettingValue) => string;
  readonly choose: (row: SettingRowModel, onChosen: (value: SettingValue) => void) => void;
}

export interface SettingItemProps {
  readonly row: SettingRowModel;
  readonly value: SettingValue;
  /** `false` when there is nothing to save. */
  readonly onChange: (value: SettingValue) => boolean;
  /** Absent: it applies. */
  readonly applies?: boolean;
  readonly found?: TextRange | undefined;
  readonly problem: SaveProblem | undefined;
  /** What the texts of the row name (an example of a date). */
  readonly examples?: Readonly<Record<string, string>>;
  /** Only the app's own rows have folders. */
  readonly folders?: FolderAccess;
}

export function settingText(
  t: TFunction,
  text: SettingText,
  examples: Readonly<Record<string, string>> = {},
): string {
  return "key" in text ? t(text.key, examples) : text.words;
}

/** One setting as web-core describes it, of the app or of a plugin: its row and the control its kind asks for. */
export function SettingItem(props: SettingItemProps) {
  const { t } = useTranslation();
  const { row, value, onChange, applies = true, problem, examples } = props;
  const { control } = row;
  const frame = {
    label: settingText(t, row.label, examples),
    found: props.found,
    ...(row.description === undefined ? {} : { description: settingText(t, row.description, examples) }),
    ...(problem === undefined
      ? {}
      : {
          problem: {
            text: problem.text,
            ...(problem.retry === undefined
              ? {}
              : { retry: { label: t("settings.retry"), onRetry: problem.retry } }),
          },
        }),
  };
  const single = (draw: Parameters<typeof SettingRow>[0]["children"]): ReactNode => (
    <SettingRow {...frame}>{draw}</SettingRow>
  );
  switch (control.kind) {
    case "toggle":
      return single(({ id, "aria-describedby": about }) => (
        <Switch
          id={id}
          aria-describedby={about}
          checked={value === true}
          disabled={!applies}
          onCheckedChange={onChange}
        />
      ));
    case "choice":
      return single((attributes) => (
        <Select
          {...attributes}
          className="w-full"
          value={typeof value === "string" ? value : ""}
          disabled={!applies}
          onChange={(event) => onChange(event.target.value)}
        >
          {control.options.some((option) => option.value === value) ? null : <option value="" />}
          {control.options.map((option) => (
            <option key={option.value} value={option.value}>
              {settingText(t, option.text, examples)}
            </option>
          ))}
        </Select>
      ));
    case "text":
    case "number":
    case "lines":
      return single((attributes) => (
        <TypedSetting attributes={attributes} kind={control.kind} value={value} onCommit={onChange} />
      ));
    case "folder": {
      const { folders } = props;
      const folder = folders?.labelOf(value) ?? "";
      return (
        <SettingRow {...frame}>
          {({ id, "aria-describedby": about }) => (
            <Button
              id={id}
              aria-describedby={about}
              aria-label={t("settings.homeFolderChoose", { folder })}
              className="w-full justify-between border-control-border bg-list-bg font-normal coarse:h-(--fd-hit-area)"
              onClick={() => folders?.choose(row, onChange)}
            >
              <span className="min-w-0 truncate">{folder}</span>
              <Icon name="folder" className="size-(--fd-icon-size) shrink-0 text-muted-fg" />
            </Button>
          )}
        </SettingRow>
      );
    }
    case "choices": {
      const chosen: readonly string[] = Array.isArray(value) ? value : [];
      return (
        <SettingRow {...frame} controls="several">
          {control.options.map((option) => (
            <Checkbox
              key={option.value}
              label={settingText(t, option.text, examples)}
              checked={chosen.includes(option.value)}
              onCheckedChange={(on) =>
                onChange(on ? [...chosen, option.value] : chosen.filter((one) => one !== option.value))
              }
            />
          ))}
        </SettingRow>
      );
    }
  }
}
