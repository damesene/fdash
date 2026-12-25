import { expect, test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

const MAX_TABS_PER_PANEL = 50;

/** A locked tab opens folders in new tabs; a panel with the most tabs it may have says why none came. */
test("a full panel says why a folder did not open from its locked tab, also at the start", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.open();
  for (let count = 1; count < MAX_TABS_PER_PANEL; count += 1) await app.press("Alt+T");
  await expect(app.left.tabs).toHaveCount(MAX_TABS_PER_PANEL);
  await app.left.goTo("/work/src");
  await app.left.expectFolder("src");
  await app.left.openTabMenu("src");
  await app.menus.choose("Tab src", "Lock tab");
  const full = `The left panel already has ${MAX_TABS_PER_PANEL} tabs`;

  await app.left.clickCrumb("work");
  await expect(app.messages.error).toHaveAccessibleName(full);
  await app.messages.dismissButton.click();
  await app.messages.expectNone();

  await app.left.goTo("/work/dst");
  await expect(app.messages.error).toHaveAccessibleName(full);

  // The address of another folder, with the tabs of the last visit.
  await app.open("/?path=/work/dst");
  await expect(app.messages.error).toHaveAccessibleName(full);
  await app.left.expectFolder("src");
  await expect(app.left.tabs).toHaveCount(MAX_TABS_PER_PANEL);
});
