/** Of the sample library. */
export interface Track {
  readonly key: number;
  readonly album: number;
  readonly path: string;
  title: string;
  artist: string;
  genre: string;
  year: string;
  number: number | undefined;
  readonly length: string;
  isTicked: boolean;
  isChanged: boolean;
}

export const IN_ALBUM = 12;

/** What all of them have, else nothing. */
export function shared(tracks: readonly Track[], name: "genre" | "year"): string {
  const [first] = tracks;
  return first !== undefined && tracks.every((track) => track[name] === first[name]) ? first[name] : "";
}

export function tracksOf(count: number): Track[] {
  return Array.from({ length: count }, (_, key) => ({
    key,
    album: Math.floor(key / IN_ALBUM),
    path: `Artist ${Math.floor(key / 60)}/Album ${Math.floor(key / IN_ALBUM)}/${String((key % IN_ALBUM) + 1).padStart(2, "0")} Track ${key}.flac`,
    title: `Track ${key}`,
    artist: `Artist ${Math.floor(key / 60)}`,
    genre: "",
    year: "",
    number: (key % IN_ALBUM) + 1,
    length: `${2 + (key % 5)}:${String((key * 7) % 60).padStart(2, "0")}`,
    isTicked: false,
    isChanged: false,
  }));
}
