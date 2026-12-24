/** Types of bundle-runtime.mjs for its TypeScript users (tooling/bench, tooling/architecture). */
export declare const FORKED_ENTRIES: readonly string[];
export declare const SERVER_ENTRIES: readonly string[];
export declare function bundleRuntime(options: {
  readonly repo: string;
  readonly target: string;
  readonly entries: readonly string[];
}): Promise<Set<string>>;
