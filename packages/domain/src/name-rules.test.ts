import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type EntryName, entryNameFromBytes, entryNameToBytes, parseEntryName } from "./entry-name.ts";
import { isWindowsDeviceName, type NameRules, nameProblem, safeName } from "./name-rules.ts";
import { unwrap } from "./result.ts";

const linux: NameRules = { charset: "posix", requiresUtf8: false, maxLength: 255 };
const smb: NameRules = { charset: "windows", requiresUtf8: true, maxLength: 255 };
const name = (value: string): EntryName => unwrap(parseEntryName(value));
const notUtf8 = unwrap(entryNameFromBytes(Uint8Array.from([0x61, 0xff, 0x62])));

describe("nameProblem", () => {
  it("accepts ordinary names on every root", () => {
    for (const value of ["a.txt", "Résumé.pdf", "photo (2).jpg", "\u{1F600}", "e\u0301"]) {
      expect(nameProblem(name(value), linux)).toBeUndefined();
      expect(nameProblem(name(value), smb)).toBeUndefined();
    }
  });

  it("finds what a Windows or SMB root cannot store", () => {
    expect(nameProblem(name("a:b"), smb)).toBe("reservedCharacter");
    expect(nameProblem(name("what?"), smb)).toBe("reservedCharacter");
    expect(nameProblem(name("tab\tname"), smb)).toBe("reservedCharacter");
    expect(nameProblem(name("CON"), smb)).toBe("reservedName");
    expect(nameProblem(name("lpt1.txt"), smb)).toBe("reservedName");
    expect(nameProblem(name("console"), smb)).toBeUndefined();
    expect(nameProblem(name("end."), smb)).toBe("trailingDotOrSpace");
    expect(nameProblem(name("end "), smb)).toBe("trailingDotOrSpace");
    expect(nameProblem(notUtf8, smb)).toBe("notUtf8");
  });

  it("refuses only a slash and too long names on a POSIX root, escaped bytes included", () => {
    expect(nameProblem(name("a:b?"), linux)).toBeUndefined();
    expect(nameProblem(name("CON"), linux)).toBeUndefined();
    expect(nameProblem(notUtf8, linux)).toBeUndefined();
    expect(nameProblem(name("x/y"), linux)).toBe("reservedCharacter");
    expect(nameProblem(notUtf8, { ...linux, requiresUtf8: true })).toBe("notUtf8");
  });

  it("measures length in UTF-8 bytes on POSIX and UTF-16 units on Windows", () => {
    const ae = name("\u00e4".repeat(128)); // 256 UTF-8 bytes, 128 UTF-16 units
    expect(nameProblem(ae, linux)).toBe("tooLong");
    expect(nameProblem(ae, smb)).toBeUndefined();
    expect(nameProblem(name("a".repeat(255)), linux)).toBeUndefined();
    expect(nameProblem(name("a".repeat(256)), smb)).toBe("tooLong");
  });
});

describe("isWindowsDeviceName", () => {
  it("covers every device name Windows reserves, COM0, LPT0 and the superscript forms included", () => {
    for (const value of ["COM0", "lpt0", "COM\u00b9", "lpt\u00b3.txt", "com9.tar.gz", "AUX", "nul."]) {
      expect(isWindowsDeviceName(value)).toBe(true);
      expect(nameProblem(name(value), smb)).toBe("reservedName");
    }
    for (const value of ["COM10", "lpt", "com\u2074", "console", "auxiliary.txt", "x.nul"]) {
      expect(isWindowsDeviceName(value)).toBe(false);
    }
  });

  it("refuses a device stem with any extension, and nothing else of that shape", async () => {
    const device = fc.constantFrom("con", "PRN", "Aux", "nul", "COM0", "com5", "LPT\u00b2", "lpt9");
    const extension = fc
      .string({ maxLength: 8 })
      .filter((text) => !text.includes("/") && !text.includes("\0"));
    await fc.assert(
      fc.property(device, extension, (stem, rest) => {
        expect(isWindowsDeviceName(`${stem}.${rest}`)).toBe(true);
        expect(isWindowsDeviceName(stem)).toBe(true);
        expect(isWindowsDeviceName(`${stem}x${rest}`)).toBe(false);
        expect(isWindowsDeviceName(safeName(name(`${stem}.${rest}a`), smb))).toBe(false);
      }),
    );
  });
});

describe("safeName", () => {
  it("keeps a name the root can store as it is (never normalised)", () => {
    const decomposed = name("e\u0301.txt");
    expect(safeName(decomposed, smb)).toBe(decomposed);
    expect(safeName(notUtf8, linux)).toBe(notUtf8);
  });

  it("suggests a close name for each problem", () => {
    expect(safeName(name('a<b>:"c"|d?*'), smb)).toBe("a_b___c__d__");
    expect(safeName(name("CON"), smb)).toBe("_CON");
    expect(safeName(name("nul.tar.gz"), smb)).toBe("_nul.tar.gz");
    expect(safeName(name("draft. "), smb)).toBe("draft__");
    expect(safeName(notUtf8, smb)).toBe("a_b");
    expect(safeName(name("x/y"), linux)).toBe("x_y");
  });

  it("shortens a long name before its extension, never inside a character", () => {
    const long = name(`${"\u00e4".repeat(200)}.mkv`);
    const short = safeName(long, linux);
    expect(short.endsWith(".mkv")).toBe(true);
    expect(entryNameToBytes(short).length).toBeLessThanOrEqual(255);
    expect(short).toBe(`${"\u00e4".repeat(125)}.mkv`);
    const emoji = safeName(name("\u{1F600}".repeat(70)), linux);
    expect(emoji).toBe("\u{1F600}".repeat(63));
  });

  it("drops an extension that leaves no room for a character before it", () => {
    const rules: NameRules = { charset: "posix", requiresUtf8: false, maxLength: 13 };
    expect(safeName(name("\u{1F300}.a\uD7B00a \u{11800}"), rules)).toBe("\u{1F300}.a\uD7B00a ");
    // Exactly enough room for one.
    expect(safeName(name("\u{1F300}\u{1F300}.abcdefgh"), rules)).toBe("\u{1F300}.abcdefgh");
  });

  it("still gives a name where not even the first character fits", () => {
    expect(safeName(name("\u{1F300}.txt"), { ...linux, maxLength: 3 })).toBe("_");
    expect(safeName(name("\u{1F300}\u{1F300}"), { ...smb, maxLength: 1 })).toBe("_");
  });

  it("does not shorten a name to one no root can store", () => {
    expect(safeName(name("CONSOLE.txt"), { ...smb, maxLength: 7 })).toBe("_CO.txt");
    expect(safeName(name("..abc"), { ...linux, maxLength: 2 })).toBe("__");
  });

  it("suggests a name that can be stored, however short the limit (property)", async () => {
    const part = fc.constantFrom(
      "CON",
      "nul",
      "com1",
      ".",
      "..",
      " ",
      "a",
      "\u00e4",
      "\uD7B0",
      "\u{1F300}",
      ":",
    );
    const value = fc
      .array(fc.oneof(part, fc.string({ unit: "binary", minLength: 1, maxLength: 3 })), {
        minLength: 1,
        maxLength: 12,
      })
      .map((parts) => parts.join(""))
      .filter((text) => parseEntryName(text).ok);
    const rules = fc.record({
      charset: fc.constantFrom<NameRules["charset"]>("posix", "windows"),
      requiresUtf8: fc.boolean(),
      maxLength: fc.integer({ min: 1, max: 24 }),
    });
    await fc.assert(
      fc.property(value, rules, (text, chosen) => {
        const suggested = safeName(name(text), chosen);
        expect(parseEntryName(suggested).ok).toBe(true);
        expect(nameProblem(suggested, chosen)).toBeUndefined();
      }),
      { numRuns: 2_000 },
    );
  });

  it("always gives a valid entry name the rules accept (property)", async () => {
    const value = fc
      .string({ unit: "binary", minLength: 1, maxLength: 300 })
      .filter((text) => parseEntryName(text).ok);
    const rules = fc.record({
      charset: fc.constantFrom<NameRules["charset"]>("posix", "windows"),
      requiresUtf8: fc.boolean(),
      maxLength: fc.integer({ min: 8, max: 255 }),
    });
    await fc.assert(
      fc.property(value, rules, (text, chosen) => {
        const suggested = safeName(name(text), chosen);
        expect(parseEntryName(suggested).ok).toBe(true);
        // Escaped bytes may stay on a root that does not require UTF-8.
        expect(nameProblem(suggested, chosen)).toBeUndefined();
      }),
    );
  });
});
