/**
 * `docs/architecture.md` describes structure and rules; each topic's details live in a file under
 * `docs/architecture/` (m6-change-amplification B6, decisions-log 2026-12-23). The overview had
 * grown to 1,700 lines with table rows of 10 KB, so every change touched it and conflicted. These
 * budgets fail when it grows again: a new detail goes into its topic file.
 */
export const MAX_LINES = 300;
/** A table row or paragraph line longer than this is a detail, not an overview. */
export const MAX_LINE_LENGTH = 400;

/**
 * The overview's violations: over the line budget, a line over the length budget, a topic file
 * (`topics`: names in `docs/architecture/`) it does not link, or a link to a topic file that does
 * not exist (`exists` takes a path relative to `docs/`).
 */
export function architectureDocViolations(
  overview: string,
  topics: readonly string[],
  exists: (file: string) => boolean,
): string[] {
  const lines = overview.split("\n");
  const violations: string[] = [];
  const count = overview.endsWith("\n") ? lines.length - 1 : lines.length;
  if (count > MAX_LINES) {
    violations.push(
      `docs/architecture.md has ${count} lines; the budget is ${MAX_LINES}: move details into a topic file`,
    );
  }
  lines.forEach((line, index) => {
    if (line.length > MAX_LINE_LENGTH) {
      violations.push(
        `docs/architecture.md:${index + 1}: ${line.length} characters; details belong in a topic file`,
      );
    }
  });
  const linked = new Set(
    [...overview.matchAll(/\]\((architecture\/[^)#]+\.md)\)/g)].map((match) => match[1]),
  );
  for (const topic of topics) {
    if (!linked.has(`architecture/${topic}`))
      violations.push(`docs/architecture.md does not link architecture/${topic}`);
  }
  for (const link of linked) {
    if (link !== undefined && !exists(link)) {
      violations.push(`docs/architecture.md links ${link}, which does not exist`);
    }
  }
  return violations;
}
