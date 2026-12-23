import { expect, test } from "./fixtures/test.ts";
import { writeViewerFiles } from "./fixtures/work-root.ts";
import { FdashApp } from "./pages/fdash-app.ts";

/**
 * The app's Content-Security-Policy (brief 12, m6-plan item 9). Every test of the suite runs under
 * it and fails on a violation (the `csp` fixture); these tests check the policy itself and that the
 * watcher sees a violation when there is one.
 */

test("the app is served with a strict policy: own scripts only, no inline scripts, no eval", async ({
  page,
  csp,
}) => {
  const app = new FdashApp(page);
  await app.open();
  const policy = await csp.appPolicy();
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("script-src 'self';");
  expect(policy).toContain("object-src 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).not.toContain("unsafe-eval");
  expect(policy.match(/script-src[^;]*/)?.[0]).not.toContain("unsafe-inline");
});

test("an injected inline script does not run and is reported", async ({ page, csp }) => {
  const app = new FdashApp(page);
  await app.open();
  expect(await csp.tryInlineScript()).toBe(false);
  await csp.expectReported("script-src-elem");
  csp.forget();
});

test("browsing and a plugin viewer cause no violation", async ({ page, csp }) => {
  const app = new FdashApp(page);
  writeViewerFiles();
  await app.open();
  await app.any.goTo("/work/texts", "texts");
  await app.any.openRow("hello.txt");
  await app.viewers.expectOpen("hello.txt", "Text viewer");
  await app.viewers.close("hello.txt");
  await csp.expectNone();
});
