import { Button } from "./button.tsx";

export interface BannerProps {
  readonly message: string;
  readonly actionLabel: string;
  readonly onAction: () => void;
}

/** A message across the top with one action, e.g. "A new version is available. Reload". */
export function Banner({ message, actionLabel, onAction }: BannerProps) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-4 bg-notice-bg px-3 py-banner-pad wrap-anywhere"
    >
      <span>{message}</span>
      <Button onClick={onAction}>{actionLabel}</Button>
    </div>
  );
}
