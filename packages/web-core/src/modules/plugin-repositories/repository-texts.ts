import type { PluginMisfitDto, RepositoryProblemDto } from "@fdash-app/contracts";
import type { CoreClientError } from "../../ports/index.ts";

/** A text of the module as an i18next key and its values; the app translates it. */
export interface RepositoryText {
  readonly key: string;
  readonly values?: Readonly<Record<string, string>>;
}

/** Every problem, so a new one of the contract does not compile without its place here. */
const PROBLEMS: Readonly<Record<RepositoryProblemDto, true>> = {
  notAvailable: true,
  unreachable: true,
  serverError: true,
  refusedAddress: true,
  invalidIndex: true,
  unknownFormat: true,
  tooLarge: true,
  wrongSize: true,
  wrongChecksum: true,
  interrupted: true,
};

/** Why a repository or a package cannot be had. */
export function problemText(problem: RepositoryProblemDto): RepositoryText {
  return { key: `pluginRepositories.problems.${problem}` };
}

/** Why a download failed when the repository is the reason; `null` for any other failure of the call. */
export function downloadProblem(error: CoreClientError): RepositoryText | null {
  const problem = error.kind === "api" ? error.details?.problem : undefined;
  return typeof problem === "string" && Object.hasOwn(PROBLEMS, problem)
    ? problemText(problem as RepositoryProblemDto)
    : null;
}

/** Why a version does not run on this fdash. */
export function misfitText(misfit: PluginMisfitDto): RepositoryText {
  switch (misfit.kind) {
    case "api":
      return {
        key: "pluginRepositories.misfit.api",
        values: { needs: misfit.needs, has: misfit.has.join(", ") },
      };
    case "capabilities":
      return {
        key: "pluginRepositories.misfit.capabilities",
        values: { missing: misfit.missing.join(", ") },
      };
  }
}
