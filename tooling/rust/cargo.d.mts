export function cargoVersion(cwd?: string): string | undefined;
export function builtElsewhere(): boolean;
export function isDelivered(file: string): boolean;
export function debugExecutable(repo: string): string;
export function buildDebug(
  repo: string,
  options?: { readonly locked?: boolean; readonly signal?: AbortSignal },
): Promise<boolean>;
