import { Icon, type IconName } from "./icons.tsx";

/**
 * A command's icon before its text label (owner decision 2026-12-20: the desktop header and the
 * function-key bar show icon and text). Decorative: the control is named by its text.
 */
export function LeadingIcon({ name }: { readonly name: IconName }) {
  return (
    <span aria-hidden="true" data-testid="leading-icon" className="flex shrink-0">
      <Icon name={name} className="size-(--fd-icon-size)" />
    </span>
  );
}
