// Preload of the embed probe's window: exposes one IPC round trip for the transport comparison.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("spikeIpc", () => ipcRenderer.invoke("spike:list"));
contextBridge.exposeInMainWorld("spikeIpcText", () => ipcRenderer.invoke("spike:list-text"));
