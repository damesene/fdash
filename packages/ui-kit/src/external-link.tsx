import { cn } from "./cn.ts";

export interface ExternalLinkProps {
  /** The address it opens, in a new browser tab (or the system browser in the desktop app). */
  readonly href: string;
  /** The visible text. */
  readonly text: string;
  /** The accessible name where the text alone does not say where the link goes. */
  readonly label?: string;
  readonly className?: string;
}

/**
 * A link to a page outside fdash (the source code, a licence): opens in a new tab and tells that
 * page nothing about fdash (`noopener noreferrer`). Links inside fdash are commands, never links.
 */
export function ExternalLink({ href, text, label, className }: ExternalLinkProps) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      {...(label === undefined ? {} : { "aria-label": label })}
      className={cn(
        "break-all text-link-fg underline underline-offset-2 rounded-sm outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-accent",
        className,
      )}
    >
      {text}
    </a>
  );
}
