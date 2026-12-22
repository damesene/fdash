/** The parts of a WHATWG `URL` the rule reads. */
interface UrlParts {
  readonly protocol: string;
  readonly username: string;
  readonly password: string;
  readonly hostname: string;
  readonly port: string;
}

/** The runtime's WHATWG URL parser (Node and browsers); `contracts` compiles without DOM or Node types. */
const WhatwgUrl = (globalThis as unknown as { readonly URL: new (input: string) => UrlParts }).URL;

/**
 * Whether a plugin may request `url` with the manifest's `permissions.network` (brief 8.8). The
 * one rule both fdash (a task's `http.fetch`, made by its worker) and the SDK's test harness apply
 * (M5-16). The URL is read by the WHATWG parser, as `fetch` reads it: only `http:` and `https:`,
 * no user name or password; an entry is a host name or IP address, optionally with `:port`, or
 * `*.` and a domain for its subdomains (not the domain itself). An entry without a port allows the
 * scheme's default port only. A URL that does not parse is refused.
 */
export function networkAllows(url: string | UrlParts, allowlist: readonly string[]): boolean {
  let parsed: UrlParts;
  try {
    parsed = typeof url === "string" ? new WhatwgUrl(url) : url;
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username !== "" || parsed.password !== "") return false;
  const defaultPort = parsed.protocol === "https:" ? "443" : "80";
  const host = parsed.hostname.toLowerCase();
  const port = parsed.port === "" ? defaultPort : parsed.port;
  return allowlist.some((entry) => {
    const [pattern = "", entryPort = defaultPort] = entry.toLowerCase().split(":");
    if (Number(port) !== Number(entryPort)) return false;
    return pattern.startsWith("*.") ? host.endsWith(pattern.slice(1)) : host === pattern;
  });
}
