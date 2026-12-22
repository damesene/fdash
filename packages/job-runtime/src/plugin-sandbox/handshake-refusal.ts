import { incompatibility, type PluginHelloAnswer, type PluginHostOffer } from "@fdash-app/application";
import { type DomainError, domainError } from "@fdash-app/domain";

/**
 * Why a job may not run the plugin that answered `answer` (brief 8.5): the same rule as for its
 * host (`incompatibility`), so a plugin refused there runs no task or operation either (M5-5).
 * `PLUGIN_ERROR` with reason `handshake`, or `undefined` when it may run.
 */
export function handshakeRefusal(
  pluginId: string,
  answer: PluginHelloAnswer,
  offer: PluginHostOffer,
): DomainError | undefined {
  const reason = incompatibility(answer, offer);
  return reason === undefined
    ? undefined
    : domainError("PLUGIN_ERROR", `The plugin cannot run here: ${reason}`, { pluginId, reason: "handshake" });
}
