/** The parts of the API that no case of a complete run used, one line each; empty when it used every one. */
export function coverageProblems(parts: readonly string[], used: ReadonlySet<string>): readonly string[] {
  return parts.filter((part) => !used.has(part)).map((part) => `${part}: no case uses it with success`);
}
