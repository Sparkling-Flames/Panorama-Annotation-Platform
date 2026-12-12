import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("pano", {
  request: (action: string, data?: unknown) => ipcRenderer.invoke("app:request", action, data),
  dirty: (value: boolean) => ipcRenderer.send("app:dirty", value === true),
});
