import { describe, expect, it } from "vitest";
import { CONTENT_SECURITY_HEADERS } from "./content-headers.ts";
import { CAPABILITY_CONTENT_HEADERS, PLUGIN_ASSET_HEADERS } from "./plugin-page-headers.ts";
import { APP_CSP, DEFAULT_CSP, FILE_CONTENT_CSP, PLUGIN_PAGE_CSP } from "./security-headers.ts";

/** A policy as a map of directive to its sources. */
function directives(policy: string): Map<string, readonly string[]> {
  return new Map(
    policy.split(";").map((part) => {
      const [name = "", ...sources] = part.trim().split(/\s+/);
      return [name, sources] as const;
    }),
  );
}

/** The sources a directive falls back to when it is not named (CSP Level 3). */
function scripts(policy: Map<string, readonly string[]>): readonly string[] {
  return policy.get("script-src") ?? policy.get("default-src") ?? [];
}

// The policies reviewed together (m6-plan item 9): what each kind of response may load and run.
describe("Content-Security-Policies", () => {
  it("never allow inline scripts or eval anywhere", () => {
    for (const policy of [APP_CSP, FILE_CONTENT_CSP, PLUGIN_PAGE_CSP, DEFAULT_CSP]) {
      const parsed = directives(policy);
      expect(scripts(parsed), policy).not.toContain("'unsafe-inline'");
      expect(policy, policy).not.toContain("'unsafe-eval'");
      expect(policy, policy).not.toContain("*");
    }
  });

  it("let the app load only its own origin, never be framed, and frame only its own pages", () => {
    const app = directives(APP_CSP);
    expect(app.get("default-src")).toEqual(["'self'"]);
    expect(app.get("script-src")).toEqual(["'self'"]);
    expect(app.get("object-src")).toEqual(["'none'"]);
    expect(app.get("base-uri")).toEqual(["'none'"]);
    expect(app.get("frame-ancestors")).toEqual(["'none'"]);
    expect(app.get("frame-src")).toEqual(["'self'"]);
    expect(app.get("connect-src")).toEqual(["'self'"]);
    // `style` attributes in markup stay forbidden; only `<style>` elements may be inline.
    expect(app.get("style-src")).toEqual(["'self'"]);
  });

  it("run user files and plugin pages in a sandbox, user files without any script", () => {
    const file = directives(FILE_CONTENT_CSP);
    expect(file.get("sandbox")).toEqual([]);
    expect(file.get("default-src")).toEqual(["'none'"]);
    expect(file.has("script-src")).toBe(false);
    const page = directives(PLUGIN_PAGE_CSP);
    expect(page.get("sandbox")).toEqual(["allow-scripts"]);
    expect(page.get("script-src")).toEqual(["'self'"]);
    expect(page.get("frame-ancestors")).toEqual(["'self'"]);
  });

  it("are the ones the response headers carry", () => {
    expect(CONTENT_SECURITY_HEADERS["content-security-policy"]).toBe(FILE_CONTENT_CSP);
    expect(CAPABILITY_CONTENT_HEADERS["content-security-policy"]).toBe(FILE_CONTENT_CSP);
    expect(PLUGIN_ASSET_HEADERS["content-security-policy"]).toBe(PLUGIN_PAGE_CSP);
  });
});
