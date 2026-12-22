export interface BusyOverlayProps {
  /** What is happening ("Restarting…"): the overlay's accessible name and its visible text. */
  readonly label: string;
}

/**
 * A short full-screen overlay over the whole app while it cannot be used (brief 11.11: a restart).
 * It takes no input and has no controls: it goes when its owner unmounts it. Rendered last inside
 * `UiRoot`, it covers everything but the dialogs above it.
 */
export function BusyOverlay({ label }: BusyOverlayProps) {
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={label}
      aria-busy="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop text-lg font-semibold text-fg"
    >
      <p className="rounded-lg border border-border bg-surface px-5 py-4">{label}</p>
    </div>
  );
}
