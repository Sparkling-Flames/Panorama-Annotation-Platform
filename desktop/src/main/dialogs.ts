import { dialog, type BrowserWindow } from "electron";
import { basename, extname } from "node:path";
import type { Lang } from "../model.ts";

export function dialogs(win: BrowserWindow, lang: Lang) {
  const t = (zh: string, en: string) => (lang === "zh" ? zh : en);
  async function file(title: string, extensions: string[], multi = false, defaultPath?: string) {
    const picked = await dialog.showOpenDialog(win, {
      title,
      defaultPath,
      properties: multi ? ["openFile", "multiSelections"] : ["openFile"],
      filters: [{ name: title, extensions }],
    });
    return picked.canceled ? [] : picked.filePaths;
  }
  async function directory(title: string, defaultPath?: string) {
    const picked = await dialog.showOpenDialog(win, {
      title,
      defaultPath,
      properties: ["openDirectory", "createDirectory"],
    });
    return picked.canceled ? undefined : picked.filePaths[0];
  }
  async function save(title: string, defaultName: string, extension: string) {
    const picked = await dialog.showSaveDialog(win, {
      title,
      defaultPath: defaultName + "." + extension,
      filters: [{ name: title, extensions: [extension] }],
    });
    if (picked.canceled || !picked.filePath) return;
    const path = picked.filePath;
    if (extname(path).toLowerCase() !== "." + extension)
      throw Error(t("请保留文件后缀 ", "Keep file extension ") + "." + extension);
    return path;
  }
  return { t, file, directory, save };
}

export function safeStem(name: string) {
  return (
    basename(name)
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
      .slice(0, 68)
      .trim() || "PanoLayout"
  );
}
