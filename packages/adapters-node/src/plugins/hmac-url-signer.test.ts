import { describe, expect, it } from "vitest";
import { HmacUrlSigner } from "./hmac-url-signer.ts";

describe("HmacUrlSigner", () => {
  it("verifies its own tokens and returns the payload", () => {
    const signer = new HmacUrlSigner();
    const token = signer.sign('{"p":"/media/ä.txt"}');
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(signer.verify(token)).toBe('{"p":"/media/ä.txt"}');
  });

  it("refuses tokens of another key, changed payloads or signatures, and junk", () => {
    const signer = new HmacUrlSigner();
    const token = signer.sign("payload");
    const [body = "", signature = ""] = token.split(".");
    const other = new HmacUrlSigner().sign("payload");
    const changedBody = `${Buffer.from("payloaD").toString("base64url")}.${signature}`;
    const changedSignature = `${body}.${signature.slice(0, -2)}AA`;
    for (const bad of [other, changedBody, changedSignature, body, `${token}.x`, "", "."]) {
      expect(signer.verify(bad)).toBeUndefined();
    }
  });
});
