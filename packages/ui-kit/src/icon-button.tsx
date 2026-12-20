import type { ReactNode, Ref } from "react";
import { Button, type ButtonProps } from "./button.tsx";
import { usePressTip } from "./press-tip.ts";

export interface IconButtonProps extends Omit<ButtonProps, "children" | "size" | "aria-label" | "asChild"> {
  /** The accessible name; also its tooltip (hover with a mouse, long-press with a finger). */
  readonly label: string;
  /** The icon (hidden from assistive technology). */
  readonly children: ReactNode;
  readonly ref?: Ref<HTMLButtonElement>;
}

/**
 * A square button showing only an icon, named by `label`. A mouse shows the label as the native
 * tooltip; a finger held on the button shows it above the button and the press does not click.
 */
export function IconButton({ label, children, title, ...props }: IconButtonProps) {
  const tip = usePressTip(props);
  return (
    <Button size="icon" aria-label={label} title={title ?? label} {...props} {...tip.handlers}>
      <span aria-hidden="true" className="contents">
        {children}
      </span>
      {tip.shown ? <TipBubble text={label} /> : null}
    </Button>
  );
}

/** The tooltip shown above a pressed control (not announced: the control's name says the same). */
export function TipBubble({ text }: { readonly text: string }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 -translate-x-1/2 rounded-sm bg-fg px-2 py-1 text-sm whitespace-nowrap text-surface shadow-md"
    >
      {text}
    </span>
  );
}
