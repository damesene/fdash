import { type ScreenTask, screen, ui } from "@fdash-app/plugin-sdk/screen";

/** Proposes a copy of the file it was opened on, with a name that the user types: a screen whose work ends in a plan. */
export const backup = screen(({ files, savedState, startTask, onPlan, onJob, showFile }) => {
  const saved = savedState({ name: "copy.screens", note: "" });
  const source = files?.[0]?.path;
  let looking: ScreenTask | undefined;
  let plan = "none";
  let copying = "none";
  onPlan((_id, state) => {
    plan = state;
  });
  onJob((job) => {
    if (job.kind === "plan") copying = job.status;
  });
  return () => [
    ui.textField("Name of the copy", saved.name, (typed) => {
      saved.name = typed;
    }),
    ui.textField(
      "Note",
      saved.note,
      (typed) => {
        if (typed === "bad") throw new Error("Not this one.");
        saved.note = typed;
      },
      { multiline: true },
    ),
    ui.button(
      "Back up",
      async () => {
        if (source === undefined) return;
        looking = await startTask("backup.look", { source, name: saved.name }, "Looking at the file");
      },
      { style: "primary", disabled: source === undefined || looking?.isRunning },
    ),
    source && ui.button("Show the file", () => showFile(source)),
    looking && ui.progress(looking),
    ui.text(`Plan: ${plan}. Copy: ${copying}.`),
  ];
});
