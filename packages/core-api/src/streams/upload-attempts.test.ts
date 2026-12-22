import { domainError, type Entry, ok } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { FailedUpload, MAX_UPLOAD_ATTEMPTS, runRemembered } from "./upload-attempts.ts";

const entry = { name: "x.txt" } as unknown as Entry;

describe("uploads under one idempotency key (R-B4)", () => {
  it("gives up with the last failure when every attempt meets another request's failure", async () => {
    const failures = ["first", "second", "third"].map((reason) => domainError("NO_SPACE", reason));
    let attempts = 0;
    const outcome = await runRemembered(async () => {
      // Each time, an earlier request with the same key ran and failed while this one waited: this
      // request's own body was never read.
      const failure = failures[attempts] ?? domainError("IO_ERROR", "unexpected attempt");
      attempts += 1;
      throw new FailedUpload(failure);
    });
    expect(attempts).toBe(MAX_UPLOAD_ATTEMPTS);
    expect(outcome).toEqual({ result: { ok: false, error: failures[2] }, ran: false });
  });

  it("answers its own failure at once, without another attempt", async () => {
    let attempts = 0;
    const outcome = await runRemembered(async (state) => {
      attempts += 1;
      state.ran = true;
      throw new FailedUpload(domainError("NO_SPACE", "mine"));
    });
    expect(attempts).toBe(1);
    expect(outcome).toEqual({ result: { ok: false, error: domainError("NO_SPACE", "mine") }, ran: true });
  });

  it("tries again after other requests' failures and takes its own success", async () => {
    let attempts = 0;
    const outcome = await runRemembered(async (state) => {
      attempts += 1;
      if (attempts < MAX_UPLOAD_ATTEMPTS) throw new FailedUpload(domainError("NO_SPACE", "other"));
      state.ran = true;
      return ok(ok(entry));
    });
    expect(outcome).toEqual({ result: ok(entry), ran: true });
  });
});
