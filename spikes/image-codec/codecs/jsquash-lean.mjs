// The Squoosh codecs with resizing in gamma space (no linear-light float buffers): less memory and
// time, slightly darker fine detail when downscaling.
import { init, render as renderFull } from "./jsquash.mjs";

export { init };

export function render(bytes, size, format) {
  return renderFull(bytes, size, format, { linearRGB: false });
}
