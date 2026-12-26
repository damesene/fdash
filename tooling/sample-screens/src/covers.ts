import { screen, ui } from "@fdash-app/plugin-sdk/screen";

/** Shows what the plugin's one setting is, now and after every change of it. */
export const covers = screen(async ({ settings, onSettingsChanged, openSettings }) => {
  let size = "small";
  const read = async () => {
    const values = (await settings()) as { readonly size?: string };
    size = values.size ?? "small";
  };
  await read();
  onSettingsChanged(read);
  return () => [
    ui.text(size === "large" ? "The covers are large." : "The covers are small."),
    ui.button("Settings", () => openSettings()),
  ];
});
