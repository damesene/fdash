import type { DomainError, Result, UserIdentity } from "@fdash-app/domain";
import type { AccessPolicy } from "../ports/access-policy.ts";
import type { EventPublisher } from "../ports/event-publisher.ts";
import type { UserSettingsRepository } from "../ports/user-settings-repository.ts";
import type { Revisioned, UserSettings } from "../settings.ts";

export interface SettingsDeps {
  readonly settings: UserSettingsRepository;
  readonly access: AccessPolicy;
  /** Tells the user's other open clients that their settings changed. */
  readonly events: EventPublisher;
}

/** The caller's personal settings with their revision; defaults at revision 0 when never stored. */
export class GetSettings {
  readonly #deps: SettingsDeps;

  constructor(deps: SettingsDeps) {
    this.#deps = deps;
  }

  async execute(identity: UserIdentity): Promise<Result<Revisioned<UserSettings>, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "read", {
      kind: "settings",
      ownerId: identity.id,
    });
    if (!allowed.ok) return allowed;
    return this.#deps.settings.get(identity.id);
  }
}
