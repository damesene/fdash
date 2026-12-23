/**
 * Feature modules stay in their folders (AGENTS.md "Features are modules", ADR-0031): no file
 * outside a module names the module's commands, so removing the module never leaves a dead id in
 * the core or its tests. A violation is a string literal (quoted or a template) that is one of a
 * module's command ids, or that starts with the namespace of module commands the core does not use
 * (`tabSet.` while the core has no `tabSet.*` command).
 *
 * The module names come from the registries: the folders `packages/web-core/src/modules/registry.ts`
 * and `apps/web/src/modules/registry.ts` import (`moduleFolders`), the command ids from the
 * web-core modules themselves (the test builds their commands).
 */

/** What a module may name and the core may not. */
export interface ModuleNames {
  /** The module folders (registry entries), e.g. `tab-sets`. */
  readonly folders: readonly string[];
  /** Command ids of the modules, e.g. `tabSet.save`. */
  readonly commandIds: readonly string[];
  /** Command namespaces only modules use, e.g. `tabSet`. */
  readonly namespaces: readonly string[];
}

/** The module folders a registry wires in: each `from "./<name>/index.ts"` import. */
export function moduleFolders(registrySource: string): string[] {
  return [...registrySource.matchAll(/from\s+"\.\/([a-z0-9-]+)\/index\.ts"/g)].map((match) => match[1] ?? "");
}

/** The namespaces of `commandIds` that none of `coreCommandIds` has. */
export function moduleOnlyNamespaces(
  commandIds: readonly string[],
  coreNamespaces: ReadonlySet<string>,
): string[] {
  const namespaces = commandIds.map((id) => id.split(".", 1)[0] ?? "");
  return [...new Set(namespaces)].filter((namespace) => namespace !== "" && !coreNamespaces.has(namespace));
}

/**
 * The namespaces of the core's commands, by the `commands.<namespace>.` title keys its sources
 * name (every command's title key follows its id).
 */
export function titleKeyNamespaces(source: string): string[] {
  return [...source.matchAll(/["'`]commands\.([A-Za-z]+)\./g)].map((match) => match[1] ?? "");
}

/**
 * Whether a file belongs to a module: its folders (web-core, apps/web, contracts) and its e2e
 * specs and page objects (`e2e/*-<name>.spec.ts`, `e2e/pages/<name>-*.ts`).
 */
export function isModuleFile(file: string, folders: readonly string[]): boolean {
  return folders.some(
    (name) =>
      file.startsWith(`packages/web-core/src/modules/${name}/`) ||
      file.startsWith(`apps/web/src/modules/${name}/`) ||
      file.startsWith(`packages/contracts/src/modules/${name}/`) ||
      (file.startsWith("e2e/") && !file.slice(4).includes("/") && file.endsWith(`-${name}.spec.ts`)) ||
      file.startsWith(`e2e/pages/${name}-`),
  );
}

const STRING_LITERAL = /(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/g;

function lineAt(source: string, index: number | undefined): number {
  return source.slice(0, index).split("\n").length;
}

/** `file:line: ...` for each module command id or namespace a file outside the modules names. */
export function moduleLeakViolations(file: string, source: string, names: ModuleNames): string[] {
  if (isModuleFile(file, names.folders)) return [];
  const ids = new Set(names.commandIds);
  return [...source.matchAll(STRING_LITERAL)].flatMap((match) => {
    const text = match[2] ?? "";
    const named = ids.has(text)
      ? `the module command "${text}"`
      : names.namespaces.find((namespace) => text.startsWith(`${namespace}.`)) === undefined
        ? undefined
        : `the module namespace of "${text}"`;
    return named === undefined
      ? []
      : [`${file}:${lineAt(source, match.index)}: names ${named} outside its module`];
  });
}
