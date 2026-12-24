/** Numbers of a fixed sequence, so a failure can be repeated. */
export function sequence(seed: number): (below: number) => number {
  let state = seed * 2654435761 + 1;
  return (below) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return ((state ^ (state >>> 13)) >>> 0) % below;
  };
}

/** A copy of a picture that is cut, or has some bytes changed, mostly in its first part. */
export function damage(source: Uint8Array, seed: number): Uint8Array {
  const next = sequence(seed);
  const bytes = source.slice(0, next(4) === 0 ? next(source.length) : source.length);
  for (let left = next(4); left > 0 && bytes.length > 0; left--) {
    const at = next(next(3) === 0 ? bytes.length : Math.min(200, bytes.length));
    bytes[at] = [0, 0xff, 1, 0x80, next(256)][next(5)] as number;
  }
  return bytes;
}
