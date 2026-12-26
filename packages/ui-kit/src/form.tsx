import {
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId,
} from "react";
import { cn } from "./cn.ts";
import { FOCUS_RING } from "./focus-ring.ts";

/**
 * Form controls of dialogs and settings. Native elements keep their roles (`textbox`, `combobox`,
 * `checkbox`) and the browser's own behaviour (a phone's picker for a `select`); the classes give
 * them the theme and a 44 px box on coarse input (brief 11.7 item 11).
 */

const FIELD_CONTROL = cn(
  "min-h-control w-full min-w-0 max-w-full rounded-sm border border-control-border bg-surface px-2 text-fg",
  "font-[inherit] text-[length:inherit]",
  FOCUS_RING,
  "disabled:opacity-50 read-only:opacity-80 aria-invalid:border-danger coarse:min-h-hit",
);

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** Text-like types only; a checkbox is {@link Checkbox}, a button is `Button`. */
  readonly type?: "text" | "search" | "url" | "password";
  readonly ref?: Ref<HTMLInputElement>;
  /** Values offered while one types, by the browser's own list; any other text is as good. */
  readonly suggestions?: readonly string[];
}

/** A one-line text field. */
export function Input({ className, type = "text", suggestions, ...props }: InputProps) {
  const list = useId();
  const input = (
    <input
      type={type}
      className={cn(FIELD_CONTROL, className)}
      {...(suggestions === undefined ? {} : { list })}
      {...props}
    />
  );
  if (suggestions === undefined) return input;
  return (
    <>
      {input}
      <datalist id={list}>
        {suggestions.map((value) => (
          <option key={value} value={value} />
        ))}
      </datalist>
    </>
  );
}

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  readonly ref?: Ref<HTMLTextAreaElement>;
}

/** A text field of several lines. */
export function TextArea({ className, ...props }: TextAreaProps) {
  return <textarea className={cn(FIELD_CONTROL, "min-h-text-area py-1", className)} {...props} />;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  readonly ref?: Ref<HTMLSelectElement>;
}

/** A native drop-down list (`<select>` with `<option>` children). */
export function Select({ className, ...props }: SelectProps) {
  return <select className={cn(FIELD_CONTROL, "cursor-default", className)} {...props} />;
}

export interface CheckboxProps {
  readonly label: string;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly disabled?: boolean;
  /** More about the choice, below the label and its text. */
  readonly description?: ReactNode;
}

/** A checkbox with its label; the whole label is the target. */
export function Checkbox({ label, checked, onCheckedChange, disabled, description }: CheckboxProps) {
  const descriptionId = useId();
  const control = (
    <label className="flex min-h-control items-center gap-2 coarse:min-h-hit">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-describedby={description === undefined ? undefined : descriptionId}
        onChange={(event) => onCheckedChange(event.target.checked)}
        className="size-4 shrink-0 accent-accent coarse:size-5"
      />
      {label}
    </label>
  );
  if (description === undefined) return control;
  return (
    <div>
      {control}
      <div id={descriptionId} className="pl-6 coarse:pl-7">
        {description}
      </div>
    </div>
  );
}

export interface FieldProps {
  readonly label: string;
  /** The control the label names (an `Input` or a `Select`). */
  readonly children: ReactNode;
}

/** A labelled control: the label above, the control below; the label names the control. */
export function Field({ label, children }: FieldProps) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: `children` is the control (Input or Select), wrapped so the label names it.
    <label className="grid min-w-0 gap-1">
      {label}
      {children}
    </label>
  );
}

export interface FieldGroupProps {
  /** The group's accessible name and visible legend. */
  readonly label: string;
  readonly children: ReactNode;
  /** `boxed` draws a border around the group (a section of a form). */
  readonly boxed?: boolean;
  readonly className?: string;
}

/** A named group of controls (`fieldset` and `legend`). */
export function FieldGroup({ label, children, boxed = false, className }: FieldGroupProps) {
  return (
    <fieldset
      className={cn(
        "m-0 grid min-w-0 gap-2",
        boxed ? "gap-3 rounded-sm border border-border px-3 pt-1 pb-3" : "border-0 p-0",
        className,
      )}
    >
      <legend className={cn(boxed ? "px-1" : "my-1 p-0 text-sm text-muted-fg")}>{label}</legend>
      {children}
    </fieldset>
  );
}

/** An error message of a form, read out as soon as it appears. */
export function FormError({ children }: { readonly children: ReactNode }) {
  return (
    <p role="alert" className="m-0 text-danger">
      {children}
    </p>
  );
}
