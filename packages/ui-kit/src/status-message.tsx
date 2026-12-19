export interface StatusMessageProps {
  readonly tone: "info" | "error";
  readonly title: string;
  readonly detail?: string;
}

/** A short status or error message with an accessible role. */
export function StatusMessage({ tone, title, detail }: StatusMessageProps) {
  return (
    <div className={`fd-status fd-status-${tone}`} role={tone === "error" ? "alert" : "status"}>
      <strong>{title}</strong>
      {detail === undefined ? null : <p>{detail}</p>}
    </div>
  );
}
