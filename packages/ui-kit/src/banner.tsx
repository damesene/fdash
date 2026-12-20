export interface BannerProps {
  readonly message: string;
  readonly actionLabel: string;
  readonly onAction: () => void;
}

/** A message across the top with one action, e.g. "A new version is available. Reload". */
export function Banner({ message, actionLabel, onAction }: BannerProps) {
  return (
    <div role="status" className="fd-banner">
      <span>{message}</span>
      <button type="button" onClick={onAction}>
        {actionLabel}
      </button>
    </div>
  );
}
