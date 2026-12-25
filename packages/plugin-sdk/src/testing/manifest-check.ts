import { type PluginManifest, parsePluginManifest, renamedManifestField } from "@fdash-app/contracts";
import { apiRangeProblem } from "./api-range.ts";

type Checked = { readonly manifest: PluginManifest } | { readonly problem: string };

/** The manifest as fdash reads it, or what is wrong with it for fdash or for a plugin built with this SDK. */
export function checkedManifest(raw: unknown): Checked {
  const renamed = renamedManifestField(raw);
  if (renamed !== undefined) return { problem: `The manifest is not valid:\n${renamed}` };
  const result = parsePluginManifest(raw);
  if (!result.success) {
    const issues = result.error.issues.map(
      (issue) => `${issue.path.join(".") || "(manifest)"}: ${issue.message}`,
    );
    return { problem: `The manifest is not valid:\n${issues.join("\n")}` };
  }
  const range = apiRangeProblem(result.data.api);
  if (range !== undefined) return { problem: `The manifest does not fit this SDK:\n${range}` };
  return { manifest: result.data };
}

/** What is wrong with the content of a `manifest.json`, as the harness checks it; `undefined` when nothing is. */
export function manifestProblem(raw: unknown): string | undefined {
  const checked = checkedManifest(raw);
  return "problem" in checked ? checked.problem : undefined;
}
