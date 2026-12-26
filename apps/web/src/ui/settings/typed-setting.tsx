import { Input, type SettingControlProps, TextArea } from "@fdash-app/ui-kit";
import type { SettingValue } from "@fdash-app/web-core";
import { useEffect, useRef, useState } from "react";

export interface TypedSettingProps {
  readonly attributes: SettingControlProps;
  readonly kind: "text" | "number" | "lines";
  readonly value: SettingValue;
  /** What was typed and is not saved, also when that was before the page was left. */
  readonly unsaved: SettingValue | undefined;
  /**
   * Takes what was typed and calls `onStored` once it is stored; `false` when it is stored already. A refused text
   * stays in the field.
   */
  readonly onCommit: (value: string | readonly string[], onStored: () => void) => boolean;
}

const textOf = (value: SettingValue): string =>
  Array.isArray(value) ? value.join("\n") : typeof value === "string" ? value : "";

/**
 * A setting that is typed: it is saved on Enter (not among several lines), on leaving the field and when the window
 * closes, not with every key. What was typed stays until it is stored, or for good while it cannot be; then the
 * field shows what holds, which for an emptied field is the default.
 */
export function TypedSetting({ attributes, kind, value, unsaved, onCommit }: TypedSettingProps) {
  const stored = textOf(value);
  const [typed, setTyped] = useState<string | null>(null);
  const sent = useRef<string | null>(null);
  // The stored value moved: it is what was sent, or changed elsewhere. What is typed since then stays.
  useEffect(() => {
    setTyped((current) => (current === sent.current || current === stored ? null : current));
    sent.current = null;
  }, [stored]);

  const commit = () => {
    if (typed === null || typed === sent.current) return;
    const text = kind === "lines" ? typed.split("\n").filter((line) => line !== "") : typed;
    const onStored = () => {
      setTyped((current) => (current === typed ? null : current));
      if (sent.current === typed) sent.current = null;
    };
    if (onCommit(text, onStored)) sent.current = typed;
    else setTyped(null);
  };
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => () => latest.current(), []);

  const shown = typed ?? (unsaved === undefined ? stored : textOf(unsaved));
  if (kind === "lines") {
    return (
      <TextArea
        {...attributes}
        value={shown}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={commit}
      />
    );
  }
  return (
    <Input
      {...attributes}
      inputMode={kind === "number" ? "decimal" : undefined}
      autoComplete="off"
      value={shown}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) commit();
      }}
    />
  );
}
