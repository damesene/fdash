import { type ReactNode, useId } from "react";
import { cn } from "./cn.ts";
import { Field } from "./form.tsx";

/** What the control of a {@link DescribedField} takes, so that its texts are read out with it. */
export interface DescribedControl {
  readonly "aria-describedby": string | undefined;
  readonly "aria-invalid": true | undefined;
  readonly "aria-label"?: string;
}

export interface DescribedFieldProps {
  readonly label: string;
  /** Help below the control; an `error` takes its place. */
  readonly info?: string | undefined;
  readonly error?: string | undefined;
  /** `above`; `hidden`: only read out; `own`: the control brings its own (a checkbox). */
  readonly labelled?: "above" | "hidden" | "own";
  readonly children: (control: DescribedControl) => ReactNode;
}

/** A control with its label, and one line below it that helps or says what is wrong. */
export function DescribedField({ label, info, error, labelled = "above", children }: DescribedFieldProps) {
  const id = useId();
  const text = error ?? info;
  const control = children({
    "aria-describedby": text === undefined ? undefined : id,
    "aria-invalid": error === undefined ? undefined : true,
    ...(labelled === "hidden" ? { "aria-label": label } : {}),
  });
  return (
    <div className="grid min-w-0 content-start gap-1">
      {labelled === "above" ? <Field label={label}>{control}</Field> : control}
      {text === undefined ? null : (
        <p
          id={id}
          {...(error === undefined ? {} : { role: "alert" })}
          className={cn("m-0 text-meta wrap-anywhere", error === undefined ? "text-muted-fg" : "text-danger")}
        >
          {text}
        </p>
      )}
    </div>
  );
}
