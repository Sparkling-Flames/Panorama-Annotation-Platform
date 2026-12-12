import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  screen,
  session,
} from "electron";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Lang } from "../model.ts";

const home = "pano://studio/index.html";
interface Service {
  run: (action: string, data: unknown, lang: Lang) => unknown;
  image?: (id: string) => Promise<{ bytes: Uint8Array; mime: string } | undefined>;
  close?: () => void;
}
type CreateService = (window: BrowserWindow) => Service;

export function start(role: "worker" | "project", create: CreateService) {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  let main: BrowserWindow;
  let dirty = false;
  let pending = 0;
  let lang: Lang = "zh";
  app.setAppUserModelId("PanoLayout." + role);
  app.commandLine.appendSwitch("disable-background-networking");
  app.commandLine.appendSwitch("disable-component-update");
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "pano",
      privileges: { standard: true, secure: true, supportFetchAPI: true },
    },
  ]);
  app.on("second-instance", () => {
    if (main?.isMinimized()) main.restore();
    main?.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app
    .whenReady()
    .then(() => {
      Menu.setApplicationMenu(null);
      const area = screen.getPrimaryDisplay().workAreaSize;
      // Use logical work-area pixels, allowing for the taskbar and fractional scaling.
      const width = Math.min(1490, area.width - 2);
      const height = Math.min(960, area.height - 2);
      main = new BrowserWindow({
        width,
        height,
        minWidth: Math.min(1120, width),
        minHeight: Math.min(670, height),
        backgroundColor: "#f3f6fc",
        show: false,
        webPreferences: {
          zoomFactor: Math.min(1, width / 1120, height / 670),
          preload: join(__dirname, "preload.cjs"),
          sandbox: true,
          nodeIntegration: false,
          contextIsolation: true,
          webSecurity: true,
          devTools: false,
          spellcheck: false,
        },
      });
      const service = create(main);
      const local = session.defaultSession;
      local.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      local.setPermissionCheckHandler(() => false);
      local.webRequest.onBeforeRequest(
        { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
        (_details, callback) => callback({ cancel: true }),
      );
      const content: Record<string, string> = {
        "/index.html": "text/html; charset=utf-8",
        "/app.js": "text/javascript",
        "/app.css": "text/css",
      };
      protocol.handle("pano", async (req) => {
        const url = new URL(req.url);
        const headers = (mime: string) => ({
          "Content-Type": mime,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        if (url.host === "studio" && Object.hasOwn(content, url.pathname)) {
          return new Response(new Uint8Array(readFileSync(join(__dirname, url.pathname))), {
            headers: headers(content[url.pathname]),
          });
        }
        const asset = /^\/(media|thumb)\/([a-zA-Z0-9_-]{1,100})$/.exec(url.pathname);
        if (url.host === "studio" && asset && service.image) {
          const img = await service.image(asset[2]);
          if (img && asset[1] === "thumb") {
            const photo = nativeImage.createFromBuffer(Buffer.from(img.bytes));
            const mini = photo.resize({
              width: Math.min(photo.getSize().width, 720),
              quality: "good",
            });
            return new Response(new Uint8Array(mini.toJPEG(88)), {
              headers: headers("image/jpeg"),
            });
          }
          if (img) return new Response(new Uint8Array(img.bytes), { headers: headers(img.mime) });
        }
        return new Response("", { status: 404 });
      });
      const view = main.webContents;
      view.setWindowOpenHandler(() => ({ action: "deny" }));
      view.on("will-navigate", (e) => e.preventDefault());
      view.on("will-attach-webview", (e) => e.preventDefault());
      function trusted(e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) {
        return e.sender === view && e.senderFrame === view.mainFrame && e.senderFrame.url === home;
      }
      ipcMain.on("app:dirty", (e, value) => {
        if (trusted(e)) dirty = value === true;
      });
      ipcMain.handle("app:request", async (e, action, data) => {
        try {
          if (!trusted(e) || typeof action !== "string")
            throw Error("拒绝未知请求 / Invalid request");
          if (action === "language") {
            lang = data === "en" ? "en" : "zh";
            return { ok: true };
          }
          pending++;
          try {
            return { ok: true, value: await service.run(action, data, lang) };
          } finally {
            pending--;
          }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      });
      main.once("ready-to-show", () => main.show());
      main.on("close", (event) => {
        const zh = lang === "zh";
        if (pending) {
          event.preventDefault();
          dialog.showMessageBoxSync(main, {
            type: "info",
            message: zh
              ? "正在读写本地文件，请等操作结束后再关闭。"
              : "Files are being processed. Wait for the operation to finish before closing.",
          });
          return;
        }
        if (!dirty) return;
        const choice = dialog.showMessageBoxSync(main, {
          type: "warning",
          buttons: zh ? ["返回编辑", "放弃未保存内容并退出"] : ["Keep editing", "Discard and exit"],
          message: zh
            ? "仍有未保存的更改或未完成的点对。"
            : "There are unsaved changes or an unfinished point pair.",
          cancelId: 0,
          defaultId: 0,
        });
        if (choice === 0) event.preventDefault();
      });
      main.on("closed", () => service.close?.());
      return main.loadURL(home);
    })
    .catch((err) => {
      dialog.showErrorBox("PanoLayout", String(err));
      app.quit();
    });
}
