import type { ReactNode } from "react";
import { cn } from "./cn.ts";
import { type Tone, ToneIcon, toneText } from "./tone-icon.tsx";

export interface NoticeProps {
  readonly tone: Tone;
  readonly text: string;
  /** Buttons that belong to it. */
  readonly actions?: ReactNode;
}

/** Something the user should not miss, with a tone and buttons, among the parts of a view. An error is read out at once. */
export function Notice({ tone, text, actions }: NoticeProps) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-sm border border-border bg-surface px-3 py-banner-pad"
    >
      <span className="flex min-w-0 flex-1 basis-(--fd-field-min-width) items-baseline gap-2">
        <ToneIcon tone={tone} />
        <span className={cn("min-w-0 whitespace-pre-line wrap-anywhere", tone === "error" && toneText(tone))}>
          {text}
        </span>
      </span>
      {actions === undefined ? null : <span className="flex shrink-0 flex-wrap gap-2">{actions}</span>}
    </div>
  );
}
