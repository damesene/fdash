import type { PluginManifestInfo } from "@fdash-app/application";
import {
  checkWhen,
  formatWhenError,
  newerManifestVersion,
  PLUGIN_MANIFEST_VERSION,
  type PluginManifest,
  parsePluginManifest,
} from "@fdash-app/contracts";
import { type DomainError, domainError, err, ok, type PluginId, type Result } from "@fdash-app/domain";

/** Most validation issues listed in an error; the rest are counted. */
const MAX_ISSUES = 10;

/**
 * Reads a `manifest.json` value at the boundary (principle 10): the contract schema validates it,
 * then it is mapped to the core's model. Errors are `VALIDATION_ERROR` naming the fields
 * (`details.issues`) or the newer manifest format.
 */
export function manifestFromJson(raw: unknown): Result<PluginManifestInfo, DomainError> {
  const newer = newerManifestVersion(raw);
  if (newer !== undefined) {
    return err(
      domainError(
        "VALIDATION_ERROR",
        `manifest.json has manifestVersion ${newer}; this fdash reads version ${PLUGIN_MANIFEST_VERSION}`,
      ),
    );
  }
  const parsed = parsePluginManifest(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map(
      (issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`,
    );
    return err(
      domainError("VALIDATION_ERROR", `manifest.json is invalid: ${issues.slice(0, 3).join("; ")}`, {
        issues: issues.slice(0, MAX_ISSUES),
        issueCount: issues.length,
      }),
    );
  }
  const problem = whenClauses(parsed.data)
    .map(({ field, source }) => {
      const checked = checkWhen(source);
      return checked.ok ? undefined : `${field}: ${formatWhenError(source, checked.error)}`;
    })
    .find((found) => found !== undefined);
  if (problem !== undefined) {
    return err(
      domainError("VALIDATION_ERROR", `manifest.json is invalid: ${problem}`, {
        issues: [problem],
        issueCount: 1,
      }),
    );
  }
  return ok(toInfo(parsed.data));
}

/** Every when clause of a manifest with the field it is in (`contributes.commands.0.when`). */
function whenClauses(manifest: {
  readonly contributes: {
    readonly commands: readonly {
      readonly when?: string | undefined;
      readonly variants: readonly { readonly when: string }[];
    }[];
  };
}): readonly { readonly field: string; readonly source: string }[] {
  return manifest.contributes.commands.flatMap((command, index) => [
    ...(command.when === undefined
      ? []
      : [{ field: `contributes.commands.${index}.when`, source: command.when }]),
    ...command.variants.map((variant, at) => ({
      field: `contributes.commands.${index}.variants.${at}.when`,
      source: variant.when,
    })),
  ]);
}

/**
 * Context keys the manifest's when clauses read that this fdash does not know (ADR-0025): they
 * evaluate to `undefined`, so the commands stay hidden; the discovery logs them once per plugin.
 */
export function unknownWhenKeys(manifest: PluginManifestInfo): readonly string[] {
  const keys = whenClauses(manifest).flatMap(({ source }) => {
    const checked = checkWhen(source);
    return checked.ok ? checked.unknownKeys : [];
  });
  return [...new Set(keys)];
}

function toInfo(manifest: PluginManifest): PluginManifestInfo {
  const { contributes } = manifest;
  return {
    id: manifest.id as PluginId,
    name: manifest.name,
    version: manifest.version,
    sdk: manifest.sdk,
    ...(manifest.description === undefined ? {} : { description: manifest.description }),
    entry: manifest.entry,
    capabilities: manifest.capabilities,
    activation: manifest.activation,
    permissions: manifest.permissions,
    contributes: {
      ...contributes,
      vfsProviders: contributes.vfsProviders.map((provider) => ({
        ...provider,
        signatures: provider.signatures.map(({ offset, hex }) => ({ offset, bytes: hexBytes(hex) })),
      })),
    },
  };
}

function hexBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}
