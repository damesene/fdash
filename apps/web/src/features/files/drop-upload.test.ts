import { describe, expect, it } from "vitest";
import { droppedUpload } from "./drop-upload.ts";

const work = { rootId: "work", segments: ["dst"] };
const file = (name: string) => new File([name], name);

describe("droppedUpload", () => {
  it("makes a dropped folder tree one upload: each file with its path, every folder, empty ones too", () => {
    const top = file("top.txt");
    const b = file("b.jpg");
    const upload = droppedUpload(work, {
      files: [
        { folders: [], file: top },
        { folders: ["photos", "2026"], file: b },
      ],
      folders: [["photos"], ["photos", "2026"], ["photos", "empty"]],
    });
    expect(upload).toEqual({
      dir: work,
      files: [
        { path: ["top.txt"], file: top },
        { path: ["photos", "2026", "b.jpg"], file: b },
      ],
      folders: [["photos"], ["photos", "2026"], ["photos", "empty"]],
    });
  });

  it("uploads files dropped alone straight into the folder, with no folders to create", () => {
    const a = file("a");
    expect(droppedUpload(work, { files: [{ folders: [], file: a }], folders: [] })).toEqual({
      dir: work,
      files: [{ path: ["a"], file: a }],
      folders: [],
    });
  });
});
