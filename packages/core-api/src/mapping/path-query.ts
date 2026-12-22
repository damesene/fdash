import { type DomainError, domainError, err, type Result, VfsPath } from "@fdash-app/domain";

/** The text form of a path from a query string (`/media/a%2Fb`), as a `VfsPath`. */
export function pathFromQuery(text: string): Result<VfsPath, DomainError> {
  const parsed = VfsPath.parseText(text);
  return parsed.ok ? parsed : err(domainError("VALIDATION_ERROR", "Invalid path", { path: text }));
}
