import type { ReactNode, Ref } from "react";
import { Button, type ButtonProps } from "./button.tsx";

export interface IconButtonProps extends Omit<ButtonProps, "children" | "size" | "aria-label" | "asChild"> {
  /** The accessible name; also shown as a tooltip. Required: an icon has no name of its own. */
  readonly label: string;
  /** The icon (hidden from assistive technology). */
  readonly children: ReactNode;
  readonly ref?: Ref<HTMLButtonElement>;
}

/** A square button showing only an icon, named by `label`. */
export function IconButton({ label, children, title, ...props }: IconButtonProps) {
  return (
    <Button size="icon" aria-label={label} title={title ?? label} {...props}>
      <span aria-hidden="true">{children}</span>
    </Button>
  );
}
