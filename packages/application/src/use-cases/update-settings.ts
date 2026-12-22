import type { DomainError, Result, UserIdentity } from "@fdash-app/domain";
import type { Revisioned, UserSettings, UserSettingsPatch } from "../settings.ts";
import type { SettingsDeps } from "./get-settings.ts";

/**
 * Changes some of the caller's settings, based on the revision the client saw (ADR-0019): when the
 * stored settings changed meanwhile the result is `CONFLICT` with `details.currentRevision`, and
 * nothing is written. A change is announced as `settings.changed` to the user's other clients.
 */
export class UpdateSettings {
  readonly #deps: SettingsDeps;

  constructor(deps: SettingsDeps) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    patch: UserSettingsPatch,
    baseRevision: number,
  ): Promise<Result<Revisioned<UserSettings>, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "write", {
      kind: "settings",
      ownerId: identity.id,
    });
    if (!allowed.ok) return allowed;
    const updated = await this.#deps.settings.update(identity.id, patch, baseRevision);
    if (updated.ok) {
      this.#deps.events.publish({
        type: "settings.changed",
        userId: identity.id,
        revision: updated.value.revision,
      });
    }
    return updated;
  }
}
