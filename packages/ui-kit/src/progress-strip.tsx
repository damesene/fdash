import { Button } from "./button.tsx";
import { ProgressBar } from "./progress-bar.tsx";

export interface ProgressStripProps {
  /** The accessible name, e.g. "Jobs, 2 running, 40 %". */
  readonly label: string;
  /** The text shown, e.g. "2 jobs running · 40 %". */
  readonly text: string;
  /** Done fraction of the running jobs together; absent while unknown. */
  readonly fraction?: number;
  /** Whether jobs run (the bar shows); only drafts waiting to be pasted: text only. */
  readonly showProgress?: boolean;
  readonly onOpen: () => void;
}

/**
 * A thin full-width strip above the phone's action bar while jobs run or clipboard drafts wait to
 * be pasted (owner decision 2026-12-20): their count and progress together; a tap opens the jobs
 * sheet.
 */
export function ProgressStrip({ label, text, fraction, showProgress = true, onOpen }: ProgressStripProps) {
  return (
    <Button
      variant="ghost"
      aria-label={label}
      aria-haspopup="dialog"
      onClick={onOpen}
      className="h-auto w-full flex-col items-stretch gap-0.5 rounded-none border-0 border-t border-border bg-statusbar-bg px-3 py-1 text-meta"
    >
      <span className="truncate text-left text-muted-fg">{text}</span>
      {/* The strip's name says the progress; the bar is its picture. */}
      {showProgress ? (
        <span aria-hidden="true" className="contents">
          <ProgressBar label={label} {...(fraction === undefined ? {} : { fraction })} />
        </span>
      ) : null}
    </Button>
  );
}
