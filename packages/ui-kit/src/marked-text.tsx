/** Part of a text, in UTF-16 units: from `start` up to, not including, `end`. */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/** A text with the part a search found marked. */
export function MarkedText({
  text,
  found,
}: {
  readonly text: string;
  readonly found?: TextRange | undefined;
}) {
  if (found === undefined || found.end <= found.start) return text;
  return (
    <>
      {text.slice(0, found.start)}
      <mark className="rounded-sm bg-job-waiting-bg text-inherit">{text.slice(found.start, found.end)}</mark>
      {text.slice(found.end)}
    </>
  );
}
