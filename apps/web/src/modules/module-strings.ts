import type { WebModule } from "./web-module.ts";

type Dictionary = Readonly<Record<string, unknown>>;

const isDictionary = (value: unknown): value is Dictionary =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function merge(base: Dictionary, extra: Dictionary): Dictionary {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(extra)) {
    const current = merged[key];
    merged[key] = isDictionary(current) && isDictionary(value) ? merge(current, value) : value;
  }
  return merged;
}

/** The app's dictionary with the strings of the modules that run (a module's key wins). */
export function withModuleStrings(base: Dictionary, modules: readonly WebModule[]): Dictionary {
  return modules.reduce((dictionary, module) => merge(dictionary, module.strings ?? {}), base);
}
