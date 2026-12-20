import * as RadixToolbar from "@radix-ui/react-toolbar";
import type { ReactNode, Ref } from "react";
import { type ButtonSize, type ButtonVariant, buttonVariants } from "./button.tsx";
import { cn } from "./cn.ts";

export interface ToolbarProps {
  /** The accessible name of the toolbar. */
  readonly label: string;
  readonly orientation?: "horizontal" | "vertical";
  readonly className?: string;
  readonly children: ReactNode;
  readonly ref?: Ref<HTMLDivElement>;
}

/**
 * A toolbar (Radix): one Tab stop, arrow keys move between its buttons (wrapping), Home and End
 * jump to the ends. Items keep `--fd-control-gap` apart, so their hit areas never cover each other.
 */
export function Toolbar({ label, orientation = "horizontal", className, children, ref }: ToolbarProps) {
  return (
    <RadixToolbar.Root
      ref={ref}
      aria-label={label}
      orientation={orientation}
      loop
      className={cn(
        "flex min-w-0 gap-(--fd-control-gap)",
        orientation === "vertical" ? "flex-col" : "items-center",
        className,
      )}
    >
      {children}
    </RadixToolbar.Root>
  );
}

export interface ToolbarButtonProps {
  readonly onClick: () => void;
  readonly children: ReactNode;
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly disabled?: boolean;
  /** An accessible name when the content does not give one (an icon). */
  readonly label?: string;
  readonly pressed?: boolean;
  /** The keys that run the same command (`aria-keyshortcuts`). */
  readonly keyShortcuts?: string;
  readonly className?: string;
  readonly ref?: Ref<HTMLButtonElement>;
}

/** A button inside a `Toolbar`, styled like `Button`. */
export function ToolbarButton({
  onClick,
  children,
  variant = "ghost",
  size,
  disabled,
  label,
  pressed,
  keyShortcuts,
  className,
  ref,
}: ToolbarButtonProps) {
  return (
    <RadixToolbar.Button
      ref={ref}
      type="button"
      onClick={onClick}
      disabled={disabled}
      {...(label === undefined ? {} : { "aria-label": label })}
      {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
      {...(keyShortcuts === undefined || keyShortcuts === "" ? {} : { "aria-keyshortcuts": keyShortcuts })}
      className={cn(buttonVariants({ variant, size }), className)}
    >
      {children}
    </RadixToolbar.Button>
  );
}

/**
 * Makes its single child (an `IconButton`, a `Button`) an item of the enclosing `Toolbar`: it joins
 * the toolbar's arrow-key navigation and keeps its own look.
 */
export function ToolbarItem({ children }: { readonly children: ReactNode }) {
  return <RadixToolbar.Button asChild>{children}</RadixToolbar.Button>;
}

/** A visual divider between groups of toolbar buttons. */
export function ToolbarSeparator() {
  return <RadixToolbar.Separator className="mx-1 w-px self-stretch bg-border" />;
}
