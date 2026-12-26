import { cn } from "./cn.ts";
import { FOCUS_RING } from "./focus-ring.ts";
import { HIT_AREA } from "./hit-area.ts";

export interface SwitchProps {
  /** The accessible name; absent when a `<label>` names the switch by its `id` (`SettingRow`). */
  readonly label?: string;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  readonly id?: string;
  readonly "aria-describedby"?: string | undefined;
}

/**
 * On or off, applied at once (a checkbox is for a choice that is confirmed later). The place of the thumb says the
 * state as well as the colour does. Enter and Space turn it over, as on every button.
 */
export function Switch({ label, checked, onCheckedChange, ...props }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "inline-flex h-(--fd-switch-height) w-(--fd-switch-width) shrink-0 cursor-default items-center rounded-full border px-0.5",
        "transition-colors motion-reduce:transition-none disabled:opacity-50",
        checked ? "justify-end border-accent bg-accent" : "justify-start border-control-border bg-list-bg",
        FOCUS_RING,
        HIT_AREA,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn("size-(--fd-switch-thumb) rounded-full", checked ? "bg-accent-fg" : "bg-muted-fg")}
      />
    </button>
  );
}
