import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * The source folders below `packages/` and `apps/`. A package that left the repository may still have a
 * folder with its build output on a developer's machine, so a folder counts only with its `package.json`.
 */
export function sourceRoots(repo: string): string[] {
  return ["packages", "apps"].flatMap((parent) =>
    readdirSync(join(repo, parent))
      .filter((name) => existsSync(join(repo, parent, name, "package.json")))
      .map((name) => `${parent}/${name}/src`),
  );
}
