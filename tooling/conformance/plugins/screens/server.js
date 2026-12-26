// A screen that shows what it was opened with and every message it got. A press on `crash` ends the process, on `fail` the
// screen, on `hang` it takes nothing any more, and on `end` it is over.

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create: (host) => ({
    lifecycle: {
      hello: () => ({ apiVersion: "0.6.1", requires: [], uses: ["screens"] }),
      activate: () => undefined,
      deactivate: () => undefined,
    },
    screens: {
      async run(call, { screenId, opening }) {
        let version = 0;
        const show = (id, said, answers) => {
          version += 1;
          const element = { type: "text", id, text: JSON.stringify(said) };
          host.screen.update(call.id, { version, answers, elements: [element] });
        };
        // Nothing comes before something was said.
        const none = await host.screen.next(call.id, 10);
        show("opened", { screenId, opening, none }, 0);
        for (;;) {
          const messages = await host.screen.next(call.id);
          for (const message of messages) {
            show("said", message, message.n);
            if (message.type !== "press") continue;
            if (message.id === "crash") process.exit(3);
            if (message.id === "fail") throw Object.assign(new Error("No more"), { code: "notFound" });
            if (message.id === "hang") await new Promise(() => undefined);
            if (message.id === "end") return;
          }
        }
      },
    },
  }),
};
