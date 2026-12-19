import type { VfsProviderDeclaration } from "../plugins.ts";

/** How many leading bytes of a file detection needs for the given declarations. */
export function signatureLength(declarations: readonly VfsProviderDeclaration[]): number {
  let length = 0;
  for (const declaration of declarations) {
    for (const signature of declaration.signatures) {
      length = Math.max(length, signature.offset + signature.bytes.length);
    }
  }
  return length;
}

/**
 * Providers that can open a file, best match first: a declared signature that matches beats an
 * extension match alone; a provider whose signatures are declared but none matches is excluded
 * (a `.zip` that is not a zip). Ties keep declaration order. Pure: the caller reads `head` (the
 * first {@link signatureLength} bytes) through the file's `VfsProvider`.
 */
export function detectVfsProviders(
  fileName: string,
  head: Uint8Array,
  declarations: readonly VfsProviderDeclaration[],
): readonly VfsProviderDeclaration[] {
  const lower = fileName.toLowerCase();
  const scored: { declaration: VfsProviderDeclaration; score: number }[] = [];
  for (const declaration of declarations) {
    const byExtension = declaration.extensions.some(
      (extension) => lower.endsWith(extension) && lower !== extension,
    );
    const signatureDeclared = declaration.signatures.length > 0;
    const bySignature = declaration.signatures.some((signature) =>
      signature.bytes.every((byte, index) => head[signature.offset + index] === byte),
    );
    if (signatureDeclared && !bySignature) {
      continue;
    }
    if (bySignature || byExtension) {
      scored.push({ declaration, score: (bySignature ? 2 : 0) + (byExtension ? 1 : 0) });
    }
  }
  return scored.sort((a, b) => b.score - a.score).map((entry) => entry.declaration);
}
