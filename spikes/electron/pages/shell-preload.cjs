// Preload of the shell pages (main window and detached window): a tiny bridge to the main process.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("spike", {
  send: (channel, data) => ipcRenderer.send(`shell:${channel}`, data),
  on: (channel, listener) => ipcRenderer.on(`shell:${channel}`, (_event, data) => listener(data)),
});
