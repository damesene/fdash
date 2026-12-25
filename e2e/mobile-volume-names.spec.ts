import { test } from "./fixtures/test.ts";
import { FdashApp } from "./pages/fdash-app.ts";

test("a phone shows the volume name of a root after its name, in the list and in the places", async ({
  page,
}) => {
  const app = new FdashApp(page);
  await app.traffic.nameVolumes({ media: "Family data" });
  await app.open();
  await app.expectEntry("media, Family data");
  const places = await app.openPlaces();
  await places.open("Roots", "media, Family data");
  await app.single.expectFolder("media");
});
