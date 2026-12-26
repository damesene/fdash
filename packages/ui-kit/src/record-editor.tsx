import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { cn } from "./cn.ts";
import { Input } from "./form.tsx";

/** A cell that is edited in its place. */
export interface RecordEditor {
  readonly index: number;
  /** The id of the row: the field stays the same one when the row moves. */
  readonly row: string;
  readonly column: string;
  /** The accessible name of the field. */
  readonly label: string;
  readonly value: string;
  /** The whole text is chosen when the field appears; otherwise the caret stands at its end. */
  readonly selectsAll: boolean;
  readonly numeric: boolean;
  /** Values offered while one types. */
  readonly suggestions?: readonly string[];
  readonly problem?: string;
  readonly onChange: (value: string) => void;
  /** How the edit ended; `blur`: the focus went elsewhere. */
  readonly onEnd: (how: "enter" | "tab" | "backTab" | "escape" | "blur") => void;
}

/** The field over the edited cell. The focus goes back to the table when it ends, unless something else took it. */
export function useRecordEditor(
  editor: RecordEditor | undefined,
  table: RefObject<HTMLElement | null>,
): ReactNode | undefined {
  const isEditing = editor !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `table` is a ref.
  useEffect(() => {
    if (!isEditing) return undefined;
    return () => {
      const now = table.current?.ownerDocument.activeElement;
      if (now === null || now === table.current?.ownerDocument.body)
        table.current?.focus({ preventScroll: true });
    };
  }, [isEditing]);
  return editor === undefined ? undefined : <CellField key={`${editor.row} ${editor.column}`} {...editor} />;
}

function CellField({
  label,
  value,
  selectsAll,
  numeric,
  suggestions,
  problem,
  onChange,
  onEnd,
}: RecordEditor) {
  const input = useRef<HTMLInputElement>(null);
  /** Leaving the field after a key ended the edit is no second end. */
  const hasEnded = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the field appears.
  useEffect(() => {
    const field = input.current;
    field?.focus();
    if (selectsAll) field?.select();
    else field?.setSelectionRange(field.value.length, field.value.length);
  }, []);
  const end = (how: Parameters<RecordEditor["onEnd"]>[0]) => {
    if (hasEnded.current) return;
    hasEnded.current = true;
    onEnd(how);
  };
  return (
    <Input
      ref={input}
      {...(suggestions === undefined ? {} : { suggestions })}
      aria-label={label}
      aria-invalid={problem === undefined ? undefined : true}
      title={problem}
      value={value}
      inputMode={numeric ? "decimal" : undefined}
      autoComplete="off"
      className={cn("h-full min-h-0 coarse:min-h-0", numeric && "text-right")}
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => end("blur")}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        const how = howOf(event.key, event.shiftKey);
        event.stopPropagation();
        if (how === undefined) return;
        event.preventDefault();
        end(how);
      }}
    />
  );
}

function howOf(key: string, isShift: boolean) {
  if (key === "Enter") return "enter";
  if (key === "Tab") return isShift ? "backTab" : "tab";
  return key === "Escape" ? "escape" : undefined;
}
