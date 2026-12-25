/** Parts of the API that no case can use yet, each with the reason. Keep it near empty. */
export const EXCEPTIONS: Readonly<Record<string, string>> = {
  "plugin export events.deliver":
    "fdash never calls it: the only event it names, settings.changed, is not sent to a plugin yet",
  "plugin export settingsValidation.validate":
    "fdash never calls it: settings are checked against the schema in the manifest alone",
};

/** What a complete run left out, one line each; empty when it used every part of the API. */
export function coverageProblems(
  parts: readonly string[],
  used: ReadonlySet<string>,
  exceptions: Readonly<Record<string, string>> = EXCEPTIONS,
): readonly string[] {
  return [
    ...parts
      .filter((part) => !used.has(part) && !(part in exceptions))
      .map((part) => `${part}: no case uses it with success`),
    ...Object.keys(exceptions)
      .filter((part) => used.has(part))
      .map((part) => `${part}: a case uses it, so it is no exception any more`),
    ...Object.keys(exceptions)
      .filter((part) => !parts.includes(part))
      .map((part) => `${part}: is an exception but no part of the API`),
  ];
}
