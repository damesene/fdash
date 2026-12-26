import { screen } from "../screen.ts";
import { ui } from "../ui.ts";

/** The smallest useful screen: a value of the store in a field, and a button that saves it. */
export const greeting = screen(async ({ kv }) => {
  let name = await kv.get("name", "");
  return () => [
    ui.textField("Your name", name, (typed) => {
      name = typed;
    }),
    ui.button("Save", () => kv.set("name", name), { style: "primary" }),
  ];
});
