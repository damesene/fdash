// Generates the dummy folder the preview container serves (<repo>/.preview-data). Only made-up
// content: no real files are ever mounted into the preview. Run again to reset it.
import { mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const target = resolve(process.argv[2] ?? ".preview-data");
rmSync(target, { recursive: true, force: true });

const file = (path, content = "", mtime) => {
  const full = join(target, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
  if (mtime !== undefined) utimesSync(full, mtime, mtime);
};

const movies = [
  ["Alien (1979)", 1979],
  ["Blade Runner (1982)", 1982],
  ["Arrival (2016)", 2016],
  ["Dune: Part One (2021)", 2021],
];
for (const [title, year] of movies) {
  const stamp = new Date(`${year}-06-01T12:00:00Z`);
  file(`media/Movies/${title}/${title}.mkv`, Buffer.alloc(1024 * (year % 97), 7), stamp);
  file(`media/Movies/${title}/${title}.en.srt`, `1\n00:00:01,000 --> 00:00:03,000\n${title}\n`, stamp);
}
for (let index = 1; index <= 12; index += 1) {
  file(
    `media/Music/Dummy Band/Album ${index % 3}/${String(index).padStart(2, "0")} Track ${index}.flac`,
    Buffer.alloc(2048, index),
  );
}
file("media/Documents/readme.md", "# Preview data\n\nEverything here is generated dummy content.\n");
file("media/Documents/notes.txt", "Line one\nLine two\n");
file("media/Documents/page.html", "<h1>Not rendered as a page</h1><script>alert('never runs')</script>\n");
file("media/Documents/Reports 2026/Q1.csv", "month,value\nJan,1\nFeb,2\nMar,3\n");
file("media/Documents/.hidden-settings", "hidden=true\n");
file("media/Names/colon: in name.txt", "a colon\n");
file("media/Names/percent 100%.txt", "percent\n");
file("media/Names/plus+sign & ampersand #hash.txt", "specials\n");
file("media/Names/Žluťoučký kůň.txt", "Czech diacritics\n");
file("media/Names/emoji 😀.txt", "astral\n");
writeFileSync(
  Buffer.concat([
    Buffer.from(join(target, "media/Names/")),
    Buffer.from([0x62, 0x61, 0x64, 0xff, 0x2e, 0x74, 0x78, 0x74]),
  ]),
  "invalid UTF-8 name\n",
);
for (let index = 0; index < 5000; index += 1)
  file(`media/Big folder/file-${String(index).padStart(5, "0")}.txt`, `${index}\n`);
let deep = "media/Deep";
for (let level = 1; level <= 12; level += 1) deep += `/level ${level}`;
file(`${deep}/bottom.txt`, "the bottom\n");
symlinkSync("Movies", join(target, "media/Link to Movies"));
symlinkSync("/etc", join(target, "media/Link outside the root"));
file("backup/old/archive-2020.txt", "read-only root\n");
console.log(`Dummy data written to ${target}`);
