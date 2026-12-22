import { formatSegmentDisplay } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { editableName, parseEditedName, sameSegment } from "./edited-name.ts";

/** `bad<0xFF>.txt`: not valid UTF-8. */
const bad = { bytes: "YmFk/y50eHQ=" };

describe("editableName and parseEditedName", () => {
  it("edits a UTF-8 name as it is and sends it as a string", () => {
    expect(editableName("Alien: 100%.mkv")).toEqual({ text: "Alien: 100%.mkv", escaped: false });
    expect(parseEditedName("Alien: 100%.mkv", false)).toBe("Alien: 100%.mkv");
    // The escaped display form of other names is plain text here.
    expect(parseEditedName("bad\\xFF.txt", false)).toBe("bad\\xFF.txt");
  });

  it("edits a name that is not UTF-8 in its canonical text form and keeps its bytes", () => {
    expect(formatSegmentDisplay(bad)).toBe("bad\\xFF.txt");
    expect(editableName(bad)).toEqual({ text: "bad%FF.txt", escaped: true });
    expect(parseEditedName("bad%FF.txt", true)).toEqual(bad);
    // Changing the text part keeps the byte: `bad<0xFF>.log`.
    expect(parseEditedName("bad%FF.log", true)).toEqual({ bytes: "YmFk/y5sb2c=" });
    expect(parseEditedName("bad%ff.log", true)).toEqual({ bytes: "YmFk/y5sb2c=" });
  });

  it("sends a plain string when the edit leaves valid UTF-8", () => {
    expect(parseEditedName("good.txt", true)).toBe("good.txt");
    expect(parseEditedName("caf%C3%A9 %25", true)).toBe("café %");
    expect(parseEditedName("😀%3A", true)).toBe("😀:");
  });

  it("rejects what cannot be a name", () => {
    for (const text of ["", " ", ".", "..", "a/b", "a\0b"]) expect(parseEditedName(text, false)).toBeNull();
    for (const text of ["100%", "%G1", "a%2Fb", "%00", "%2E", "%2E%2E"])
      expect(parseEditedName(text, true)).toBeNull();
  });

  it("compares names by their bytes", () => {
    expect(sameSegment(bad, { bytes: "YmFk/y50eHQ=" })).toBe(true);
    expect(sameSegment("a.txt", { bytes: "YS50eHQ=" })).toBe(true);
    expect(sameSegment(bad, "bad\\xFF.txt")).toBe(false);
  });

  it("round-trips every byte between text and segment", () => {
    for (let byte = 1; byte < 256; byte += 1) {
      if (byte === 0x2f) continue;
      const text = `a%${byte.toString(16).toUpperCase().padStart(2, "0")}b`;
      const segment = parseEditedName(text, true);
      expect(segment).not.toBeNull();
      if (segment === null || typeof segment === "string") continue;
      expect(editableName(segment).text).toBe(text);
      expect(parseEditedName(editableName(segment).text, true)).toEqual(segment);
    }
  });
});
