import { expect, it } from "vitest";
import { notationFacts } from "./notation-sample.ts";

it("shows how names, variants, absent options, parameters and answers are written in JavaScript", () => {
  const facts = notationFacts();
  expect(facts["notation of js KindOfItem"]).toContain('{ tag: "withText"; val: string; }');
  expect(facts["notation of js FullItem"]).toContain("fileSize?: number | undefined;");
  expect(facts["notation of js HostItemStore.getItem"]).toBe(
    "getItem(id: ItemId, maxSize?: number): Promise<FullItem | null>",
  );
  expect(facts["notation of js HostItemStore.setItem"]).toBe("setItem(item: FullItem): Promise<void>");
  expect(facts["notation of js GuestItemHandler.handle"]).toContain("Promise<string | null>");
});
