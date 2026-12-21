import { cn } from "./cn.ts";

export interface StatusMessageProps {
  readonly tone: "info" | "error";
  /** The message, drawn strong. */
  readonly text: string;
  readonly detail?: string;
}

/** A short status or error message with an accessible role. */
export function StatusMessage({ tone, text, detail }: StatusMessageProps) {
  return (
    <div
      className={cn("grid gap-2", tone === "error" && "text-danger")}
      role={tone === "error" ? "alert" : "status"}
    >
      <strong>{text}</strong>
      {detail === undefined ? null : <p className="m-0">{detail}</p>}
    </div>
  );
}
