import { screen, ui } from "@fdash-app/plugin-sdk/screen";

/** Keeps every letter as it comes, without a button: nothing may be missing when its tab or the page goes away. */
export const notes = screen(async ({ kv }) => {
  let text = await kv.get("notes", "");
  return () => [
    ui.textField("Notes", text, (typed) => {
      text = typed;
      return kv.set("notes", text);
    }),
  ];
});
