// Real X input for the spike under Xvfb, with no xdotool or libXtst installed: the pure JavaScript
// `x11` client speaks the XTEST extension (fake button presses and pointer motion the X server
// treats like a real mouse) and reads the screen for screenshots.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const x11 = require("x11");
const xtestExt = require("x11/lib/ext/xtest.js");

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export function connectX() {
  return new Promise((resolve, reject) => {
    const client = x11.createClient((error, display) => {
      if (error) return reject(error);
      const X = display.client;
      const screen = display.screen[0];
      xtestExt.requireExt(display, (extError, xtest) => {
        if (extError) return reject(extError);
        const motion = (p) => xtest.FakeInput(xtest.MotionNotify, 0, 0, screen.root, p.x, p.y);
        const button = (down) =>
          xtest.FakeInput(down ? xtest.ButtonPress : xtest.ButtonRelease, 1, 0, 0, 0, 0);
        resolve({
          /** Press at `from`, move in steps to `to`, release there: one real drag. */
          async drag(from, to, { steps = 20, stepMs = 16 } = {}) {
            motion(from);
            await sleep(100);
            button(true);
            await sleep(100);
            for (let i = 1; i <= steps; i += 1) {
              motion({
                x: Math.round(from.x + ((to.x - from.x) * i) / steps),
                y: Math.round(from.y + ((to.y - from.y) * i) / steps),
              });
              await sleep(stepMs);
            }
            await sleep(100);
            button(false);
            await sleep(100);
          },
          /** The whole screen as BGRA pixels (Xvfb's 24-bit visual uses 32 bits per pixel). */
          screenshot() {
            const width = screen.pixel_width;
            const height = screen.pixel_height;
            return new Promise((done, fail) =>
              X.GetImage(2, screen.root, 0, 0, width, height, 0xffffffff, (imageError, image) => {
                if (imageError) return fail(imageError);
                done({ width, height, data: Buffer.from(image.data) });
              }),
            );
          },
          close: () => X.terminate?.() ?? client.end?.(),
        });
      });
    });
    client.on("error", reject);
  });
}
