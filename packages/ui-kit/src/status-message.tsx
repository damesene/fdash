import { cn } from "./cn.ts";

export interface StatusMessageProps {
  readonly tone: "info" | "error";
  readonly title: string;
  readonly detail?: string;
}

/** A short status or error message with an accessible role. */
export function StatusMessage({ tone, title, detail }: StatusMessageProps) {
  return (
    <div
      className={cn("grid gap-2", tone === "error" && "text-danger")}
      role={tone === "error" ? "alert" : "status"}
    >
      <strong>{title}</strong>
      {detail === undefined ? null : <p className="m-0">{detail}</p>}
    </div>
  );
}
