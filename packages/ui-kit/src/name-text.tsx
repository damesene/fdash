import { cn } from "./cn.ts";

export interface NameTextProps {
  readonly text: string;
  /** Describes what the name stands for (the volume name of a drive), in the muted colour after it. */
  readonly secondary?: string | undefined;
  /** The size of the name. */
  readonly className?: string;
}

/**
 * The name of an item in a list with an optional secondary text after it. When there is no room the
 * secondary text is cut first, so a short name is always whole. Whoever draws it as an accessible
 * element names that with {@link accessibleNameOf}.
 */
export function NameText({ text, secondary, className }: NameTextProps) {
  if (secondary === undefined) return <span className={cn("min-w-0 truncate", className)}>{text}</span>;
  return (
    <span className="flex min-w-0 items-baseline gap-2">
      <span className={cn("max-w-full shrink-0 truncate", className)}>{text}</span>
      <span data-testid="secondary-text" className="min-w-0 truncate text-meta text-muted-fg">
        {secondary}
      </span>
    </span>
  );
}

/** A name read out with its secondary text: "D:, data". */
export function accessibleNameOf(text: string, secondary: string | undefined): string {
  return secondary === undefined ? text : `${text}, ${secondary}`;
}
