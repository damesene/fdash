import type { SettingsCopy } from "../settings/settings-copy.ts";

/**
 * Where a device keeps a copy of the user's settings (ADR-0053), so that its next start has them from the first
 * paint, before the core answers. Synchronous for that reason; `undefined` when there is none or it cannot be read.
 */
export interface SettingsCopyStore {
  load(): unknown;
  save(copy: SettingsCopy): void;
}
