// The desktop app's core process under plain Node, for the process test: stands in for Electron's
// `process.parentPort` (a utility process's link) with channels multiplexed over the Node IPC link
// (`LinkedChannels`), then runs the real entry, `src/core/core-main.ts`.
import { LinkedChannels } from "../src/test-support/linked-channels.ts";

const links = new LinkedChannels((message) => process.send?.(message));

/** A linked channel shaped like Electron's `MessagePortMain`, as the core's link expects. */
function electronPort(id) {
  const channel = links.channel(id);
  return {
    postMessage: (message) => channel.post(message),
    on: (event, listener) => {
      if (event === "message") channel.onMessage((data) => listener({ data }));
      else channel.onClose(listener);
    },
    start: () => undefined,
    close: () => channel.close(),
  };
}

const listeners = [];
process.on("message", (message) => {
  const text = links.dispatch(message);
  if (text === undefined) return;
  const ports = text.channel === undefined ? [] : [electronPort(text.channel)];
  for (const listener of listeners) listener({ data: text.text, ports });
});
process.on("disconnect", () => process.exit(0));
process.parentPort = {
  on: (_event, listener) => listeners.push(listener),
  postMessage: (message) => process.send?.({ link: "text", text: message }),
};

await import("../src/core/core-main.ts");
