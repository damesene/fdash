const URL_PARTS = /^(https?):\/\/([^/?#]*)/i;

/**
 * Whether a task may request `url` with the manifest's `permissions.network` (brief 8.8), by the
 * rule fdash applies: `http:` and `https:` only, no user name; an entry is a host, optionally with
 * `:port`, or `*.` and a domain for its subdomains; without a port the scheme's default port only.
 */
export function networkAllows(url: string, allowlist: readonly string[]): boolean {
  const parts = URL_PARTS.exec(url);
  if (parts === null) return false;
  const scheme = (parts[1] ?? "").toLowerCase();
  const authority = (parts[2] ?? "").toLowerCase();
  if (authority.includes("@")) return false;
  const defaultPort = scheme === "https" ? "443" : "80";
  const [host = "", port = defaultPort] = authority.split(":");
  return allowlist.some((entry) => {
    const [pattern = "", entryPort = defaultPort] = entry.toLowerCase().split(":");
    if (port !== entryPort) return false;
    return pattern.startsWith("*.") ? host.endsWith(pattern.slice(1)) : host === pattern;
  });
}
