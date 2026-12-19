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

/** Providers that can open a file, split by how they may be offered (brief 8.6). */
export interface DetectedVfsProviders {
  /**
   * Enter opens the file with the first of these: the extension matches and, when the provider
   * declares signatures, one of them matches too (a `.zip` that is not a zip is excluded).
   * Signature matches rank first, then declaration order.
   */
  readonly onEnter: readonly VfsProviderDeclaration[];
  /**
   * Offered only under "Open as": the signature matches but the extension does not, for example a
   * `.docx`, `.epub` or `.jar`, which are zip files a user rarely wants to browse.
   */
  readonly openAs: readonly VfsProviderDeclaration[];
}

/**
 * Pure: the caller reads `head` (the first {@link signatureLength} bytes) through the file's
 * `VfsProvider`.
 */
export function detectVfsProviders(
  fileName: string,
  head: Uint8Array,
  declarations: readonly VfsProviderDeclaration[],
): DetectedVfsProviders {
  const lower = fileName.toLowerCase();
  const onEnter: { declaration: VfsProviderDeclaration; bySignature: boolean }[] = [];
  const openAs: VfsProviderDeclaration[] = [];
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
    if (byExtension) {
      onEnter.push({ declaration, bySignature });
    } else if (bySignature) {
      openAs.push(declaration);
    }
  }
  return {
    onEnter: onEnter
      .sort((a, b) => Number(b.bySignature) - Number(a.bySignature))
      .map((entry) => entry.declaration),
    openAs,
  };
}
