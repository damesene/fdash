import { Input, type SettingControlProps, TextArea } from "@fdash-app/ui-kit";
import type { SettingValue } from "@fdash-app/web-core";
import { useEffect, useRef, useState } from "react";

export interface TypedSettingProps {
  readonly attributes: SettingControlProps;
  readonly kind: "text" | "number" | "lines";
  readonly value: SettingValue;
  /** Takes what was typed; `false` when that is what is stored. A refused text stays in the field. */
  readonly onCommit: (value: string | readonly string[]) => boolean;
}

/**
 * A setting that is typed: it is saved on Enter (not among several lines), on leaving the field and when the window
 * closes, not with every key. What was typed stays until the stored value follows it.
 */
export function TypedSetting({ attributes, kind, value, onCommit }: TypedSettingProps) {
  const stored = Array.isArray(value) ? value.join("\n") : typeof value === "string" ? value : "";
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
    if (onCommit(text)) sent.current = typed;
    else setTyped(null);
  };
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => () => latest.current(), []);

  if (kind === "lines") {
    return (
      <TextArea
        {...attributes}
        value={typed ?? stored}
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
      value={typed ?? stored}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) commit();
      }}
    />
  );
}
