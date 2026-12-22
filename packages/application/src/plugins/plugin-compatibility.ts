import { parseVersion } from "@fdash-app/domain";
import type { PluginHelloAnswer } from "../ports/plugin-host-pool.ts";
import type { PluginHostOffer } from "./check-manifest.ts";

/**
 * Why a plugin's handshake answer rules it out (ADR-0020, brief 8.5), or `undefined`: a required
 * capability is missing, or the plugin was built against an SDK line this fdash does not implement
 * (same major; for `0.x`, same minor). The one rule for every plugin process: a plugin host
 * (`PluginHostCoordinator`), a task's sandbox and an operation sandbox (job runtime), so a plugin
 * refused by its host never runs code as a task or an operation either (M5-5).
 */
export function incompatibility(
  answer: Pick<PluginHelloAnswer, "sdkVersion" | "requires">,
  offer: PluginHostOffer,
): string | undefined {
  const missing = answer.requires.filter((name) => !offer.capabilities.includes(name));
  if (missing.length > 0) return `Requires capabilities this fdash does not offer: ${missing.join(", ")}`;
  const built = parseVersion(answer.sdkVersion);
  const line = (version: { major: number; minor: number }) =>
    version.major > 0 ? `${version.major}` : `0.${version.minor}`;
  const compatible =
    built !== undefined &&
    offer.sdkVersions.some((version) => {
      const parsed = parseVersion(version);
      return parsed !== undefined && line(parsed) === line(built);
    });
  return compatible
    ? undefined
    : `Built against SDK ${answer.sdkVersion}; this fdash implements ${offer.sdkVersions.join(", ")}`;
}
