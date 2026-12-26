import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes, Ref } from "react";
import { cn } from "./cn.ts";
import { FOCUS_RING } from "./focus-ring.ts";
import { HIT_AREA } from "./hit-area.ts";
import { PRESS_FEEDBACK } from "./press-feedback.ts";
import { NO_DRAG_REGION } from "./window-region.ts";

/** A filled button that is off looks like any other one that is: dark text on a faded accent is hard to read. */
const OFF =
  "disabled:border-border disabled:bg-surface disabled:text-fg aria-disabled:border-border aria-disabled:bg-surface aria-disabled:text-fg";

/** Classes of a button by variant and size; also used by toolbar buttons and menu items. */
export const buttonVariants = cva(
  [
    "inline-flex shrink-0 cursor-default items-center justify-center gap-1 rounded-sm border px-2",
    "font-[inherit] text-[length:inherit] leading-tight whitespace-nowrap select-none",
    FOCUS_RING,
    "disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50",
    HIT_AREA,
    PRESS_FEEDBACK,
    // Clickable inside the window's title bar (the header, `TitleBar`).
    NO_DRAG_REGION,
  ],
  {
    variants: {
      variant: {
        default: "border-border bg-surface text-fg hover:bg-hover-bg",
        primary: `border-accent bg-accent text-accent-fg hover:bg-accent/90 ${OFF}`,
        danger: `border-danger bg-danger text-danger-fg hover:bg-danger/90 ${OFF}`,
        ghost: "border-transparent bg-transparent text-fg hover:bg-hover-bg",
      },
      size: {
        md: "h-control min-w-control",
        sm: "h-[calc(var(--fd-control-height)*0.8)] px-1",
        icon: "size-control px-0 [&_svg]:size-(--fd-icon-size)",
        /** A full-width entry of a list of choices (bookmarks, folders); long names wrap. */
        item: "min-h-control w-full justify-start px-2 py-1 text-left whitespace-normal wrap-anywhere",
        /** Fills a cell of a bar (function keys, action bar). */
        bar: "h-control min-w-0 flex-1 rounded-none",
        /**
         * Fills the height of a status line (owner decision 2026-12-21: a low line, its buttons
         * wide rather than tall); the press area is the button itself, never past the line, and
         * on coarse input at least 24 px square (owner decision 2026-12-23, WCAG 2.5.8).
         */
        line: "h-auto min-h-0 min-w-(--fd-line-target) self-stretch rounded-none px-1.5 py-0 after:content-none [&_svg]:size-[1lh]",
      },
    },
    defaultVariants: { variant: "default", size: "md" },
  },
);

export type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>;
export type ButtonSize = NonNullable<VariantProps<typeof buttonVariants>["size"]>;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /** Renders the single child (for example a link) with the button's classes instead of a `<button>`. */
  readonly asChild?: boolean;
  readonly ref?: Ref<HTMLButtonElement>;
}

/** A button (shadcn/ui style). `type` defaults to "button", so it never submits a form by accident. */
export function Button({ variant, size, asChild = false, className, type, ...props }: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size }), className);
  if (asChild) return <Slot className={classes} {...props} />;
  // The variant is also an attribute: a dialog finds its primary action by it (`dialog-primary.ts`).
  return <button type={type ?? "button"} data-variant={variant} className={classes} {...props} />;
}
