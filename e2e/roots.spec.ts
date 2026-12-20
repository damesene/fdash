import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

test("the roots overview lists configured roots through the whole stack", async ({ page }) => {
  const app = new FdashApp(page);
  await app.open();
  await expect(app.left.rows).toHaveCount(3);
  await expect(app.left.row("media")).toBeVisible();
  await expect(app.left.row("work")).toBeVisible();
  await expect(app.left.row("archive")).toHaveAccessibleDescription("read-only");
});

test("deep links fall back to the SPA while unknown API routes answer the error envelope", async ({
  page,
  request,
}) => {
  const app = new FdashApp(page);
  await app.open("/media/some/folder");
  await expect(app.shell).toBeVisible();
  const api = await request.get("/api/v1/does-not-exist");
  expect(api.status()).toBe(404);
  expect(await api.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
});
