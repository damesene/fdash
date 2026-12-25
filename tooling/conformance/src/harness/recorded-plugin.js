// The entry a plugin of the suite gets in place of its own (`record-plugins.ts`): the same plugin, which says on
// the standard error output what fdash called in it and what it called in fdash with success. It stands alone,
// because a plugin's process reads only the folder of the plugin.
// Its folder is that of a plugin once it is copied, so nothing here has a `server.js` to import by name.
const { default: plugin } = await import(new URL("server.js", import.meta.url));

const said = new Set();
const say = (role, method) => {
  const line = `fdash-conformance ${role} ${method}\n`;
  if (said.has(line)) return;
  said.add(line);
  process.stderr.write(line);
};

/** The interfaces with functions that say so once they were answered. */
const saying = (role, interfaces) =>
  Object.fromEntries(
    Object.entries(interfaces).map(([name, functions]) => [
      name,
      new Proxy(functions, {
        get(target, key) {
          const value = Reflect.get(target, key);
          if (typeof value !== "function") return value;
          return (...args) => {
            const answer = value.apply(target, args);
            const done = () => say(role, `${name}.${String(key)}`);
            if (typeof answer?.then === "function") answer.then(done, () => undefined);
            else done();
            return answer;
          };
        },
      }),
    ]),
  );

// biome-ignore lint/style/noDefaultExport: the plugin host loads the default export.
export default {
  create: (host, runtime) => saying("export", plugin.create(saying("import", host), runtime)),
};
