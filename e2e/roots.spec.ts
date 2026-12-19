import { expect, test } from "@playwright/test";

test("the roots overview lists configured roots through the whole stack", async ({ page }) => {
  await page.goto("/");
  const roots = page.getByRole("list", { name: "Roots" });
  await expect(roots.getByRole("button")).toHaveCount(2);
  await expect(roots.getByRole("button", { name: "media" })).toBeVisible();
  await expect(roots.getByRole("button", { name: /archive.*read-only/ })).toBeVisible();
});

test("deep links fall back to the SPA while unknown API routes answer the error envelope", async ({
  page,
  request,
}) => {
  await page.goto("/media/some/folder");
  await expect(page.getByRole("heading", { name: "fdash" })).toBeVisible();
  const api = await request.get("/api/v1/does-not-exist");
  expect(api.status()).toBe(404);
  expect(await api.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
});
