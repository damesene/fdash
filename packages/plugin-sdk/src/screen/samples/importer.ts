import { screen } from "../screen.ts";
import { ui } from "../ui.ts";

type Step = "source" | "check" | "import";

/** A flow in steps. Where it is, what was typed and the running task survive a restart of the plugin and of fdash. */
export const importer = screen(async ({ kv, savedState, runTask, startTask, followTask, close }) => {
  const saved = savedState<{ step: Step; address: string; job: string }>({
    step: "source",
    address: "",
    job: "",
  });
  const loadFound = () => kv.get<string[]>(`found/${saved.address}`, []);
  let found = await loadFound();
  let importing = saved.job === "" ? undefined : followTask(saved.job, "Importing");

  async function look() {
    await runTask("import.look", { address: saved.address }, "Looking at the source");
    found = await loadFound();
    saved.step = "check";
  }

  async function bring() {
    importing = await startTask("import.bring", { address: saved.address }, "Importing");
    saved.job = importing.jobId;
    saved.step = "import";
  }

  const views = {
    source: () => [
      ui.textField("Address", saved.address, (typed) => {
        saved.address = typed;
      }),
      ui.button("Next", look, { style: "primary", disabled: saved.address === "" }),
    ],
    check: () => [
      ui.text(`${found.length} albums were found.`),
      ui.button("Back", () => {
        saved.step = "source";
      }),
      ui.button("Import", bring, { style: "primary", disabled: found.length === 0 }),
    ],
    import: () => [
      importing && ui.progress(importing),
      importing?.status === "succeeded" && ui.text("All albums are here."),
      // One that fdash does not know any more may have ended well: look first, before anything is imported twice.
      importing?.status === "unknown" && ui.button("Look again", look),
      (importing?.status === "failed" || importing?.status === "cancelled") && ui.button("Try again", bring),
      ui.button("Close", close, { style: "primary", disabled: importing?.isRunning }),
    ],
  };
  return () => ui.step(saved.step, views[saved.step]());
});
