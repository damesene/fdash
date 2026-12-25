import { expect, test } from "./fixtures/test.ts";
import { CALLS } from "./page-api/calls.ts";
import { FROM_FDASH, FROM_PAGE } from "./page-api/messages.ts";
import { openPage, type PageCase } from "./page-api/page-case.ts";

/**
 * Every call and message of the page API (`FRAME_RPC`, frame protocol 2) between a real page in its sandboxed
 * frame, fdash and the server. The tables have an entry for each by their type, so one added to the contract
 * without a case fails `tsc -b` in `pnpm check` (docs/testing.md "Every part of the API has a case").
 */
for (const [kind, cases] of Object.entries({ call: CALLS, message: FROM_FDASH, "page message": FROM_PAGE })) {
  for (const [name, { slot, run }] of Object.entries<PageCase>(cases)) {
    test(`a page in a ${slot} and fdash understand the ${kind} ${name}`, async ({ page, request }) => {
      const opened = await openPage(page, request, slot);
      await run(opened);
      // The case is about what its name says.
      expect([...opened.api.used]).toContain(`${kind} ${name}`);
    });
  }
}
