import type { Ref } from "react";
import { cn } from "./cn.ts";
import { EMBEDDED_HOST, EmbeddedButton } from "./embedded-button.tsx";
import { Input } from "./form.tsx";
import { Icon } from "./icons.tsx";

export interface SettingsSearchProps {
  /** The accessible name of the field, also shown in it while it is empty. */
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** The accessible name of the X that empties the field. */
  readonly clearLabel: string;
  /** The keys that lead to the field ("Ctrl+F"), shown where there is a keyboard. */
  readonly shortcut: string;
  readonly autoFocus?: boolean;
  /** Down in the field: on to the categories. */
  readonly onDown: () => void;
  readonly ref?: Ref<HTMLInputElement>;
}

/** The search field of the settings. */
export function SettingsSearch({ ref, autoFocus = false, ...props }: SettingsSearchProps) {
  return (
    <div className="relative">
      <Icon
        name="search"
        className="pointer-events-none absolute inset-y-0 left-2 z-1 my-auto size-(--fd-icon-size) text-muted-fg"
      />
      <Input
        {...(ref === undefined ? {} : { ref })}
        type="search"
        aria-label={props.label}
        aria-keyshortcuts="Control+F"
        placeholder={props.label}
        value={props.value}
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        {...(autoFocus ? { "data-autofocus": true } : {})}
        className="rounded-md bg-list-bg pr-8 pl-8 coarse:pr-10 coarse:pl-10 [&::-webkit-search-cancel-button]:appearance-none"
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          props.onDown();
        }}
      />
      {props.value !== "" ? (
        <span className={cn(EMBEDDED_HOST, "absolute inset-y-0 right-0 flex w-control justify-center")}>
          <EmbeddedButton icon="dismiss" label={props.clearLabel} onClick={() => props.onChange("")} />
        </span>
      ) : (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-1.5 my-auto h-fit rounded-sm border border-border px-1 text-sm text-muted-fg coarse:hidden"
        >
          {props.shortcut}
        </span>
      )}
    </div>
  );
}
