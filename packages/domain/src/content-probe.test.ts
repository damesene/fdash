import { describe, expect, it } from "vitest";
import { type ContentCandidate, hexBytes, looksLikeText, probeContent } from "./content-probe.ts";

/** ASCII and Latin-1 text as bytes (the domain has no `TextEncoder`). */
const text = (value: string) => Uint8Array.from(value, (char) => char.charCodeAt(0));

/** An MPEG transport stream starts every 188-byte packet with the sync byte 0x47. */
function transportStream(): Uint8Array {
  const bytes = new Uint8Array(188 * 4).fill(0xff);
  for (let packet = 0; packet < 4; packet += 1) bytes[packet * 188] = 0x47;
  bytes[5] = 0;
  return bytes;
}

const candidates: readonly ContentCandidate<string>[] = [
  {
    id: "video",
    rules: [
      {
        kind: "magic",
        priority: 60,
        magic: [0, 188, 376].map((offset) => ({ offset, bytes: hexBytes("47") })),
      },
    ],
  },
  { id: "text", rules: [{ kind: "text", priority: 10 }] },
];

describe("looksLikeText", () => {
  it("accepts UTF-8 and single-byte text with line breaks, tabs and escapes", () => {
    expect(looksLikeText(text("export const a = 1;\n\tconst b = 'e';\r\n\u001b[0m"))).toBe(true);
    expect(looksLikeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x0a]))).toBe(true);
    expect(looksLikeText(new Uint8Array())).toBe(true);
  });

  it("refuses a NUL byte and more than a few control characters", () => {
    expect(looksLikeText(new Uint8Array([0x61, 0x00, 0x62]))).toBe(false);
    const noisy = new Uint8Array(400).fill(0x61);
    for (let index = 0; index < 10; index += 1) noisy[index * 30] = 0x01;
    expect(looksLikeText(noisy)).toBe(false);
  });
});

describe("probeContent", () => {
  it("tells a TypeScript file from an MPEG transport stream", () => {
    expect(probeContent(text("import { a } from './a.ts';\n"), candidates)).toBe("text");
    expect(probeContent(transportStream(), candidates)).toBe("video");
  });

  it("answers nothing when no rule matches", () => {
    expect(probeContent(new Uint8Array([1, 0, 2, 0]), candidates)).toBeUndefined();
  });

  it("decides overlapping rules by priority, then by the longer match, then by order", () => {
    const head = hexBytes("89504e470d0a1a0a");
    const rules = (priority: number, hex: string) => [
      { kind: "magic" as const, priority, magic: [{ offset: 0, bytes: hexBytes(hex) }] },
    ];
    expect(
      probeContent(head, [
        { id: "short-high", rules: rules(70, "89") },
        { id: "long-low", rules: rules(50, "89504e47") },
      ]),
    ).toBe("short-high");
    expect(
      probeContent(head, [
        { id: "short", rules: rules(50, "89") },
        { id: "long", rules: rules(50, "89504e47") },
      ]),
    ).toBe("long");
    expect(
      probeContent(head, [
        { id: "first", rules: rules(50, "8950") },
        { id: "second", rules: rules(50, "8950") },
      ]),
    ).toBe("first");
  });

  it("never matches magic beyond the bytes read", () => {
    expect(probeContent(new Uint8Array([0x47]), candidates.slice(0, 1))).toBeUndefined();
  });
});
