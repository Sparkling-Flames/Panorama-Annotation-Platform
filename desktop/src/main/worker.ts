import { app, shell } from "electron";
import { join } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { start } from "./start.ts";
import { startIO } from "./channel.ts";
import { dialogs, safeStem } from "./dialogs.ts";
import { atomicWrite, readJson } from "../media/files.ts";
import type { Work } from "../contracts.ts";

start("worker", (win) => {
  const io = startIO();
  const base = app.getPath("userData");
  const config = join(base, "work-folder.json");
  let folder = join(base, "Workspaces");
  if (existsSync(config)) {
    try {
      const v = readJson(config);
      if (typeof v === "string") folder = v;
    } catch {
      /* Broken preferences never remove stored tasks. */
    }
  }
  let workName = "";
  async function library(path: string) {
    return { folder: path, items: await io.call({ action: "list", folder: path }) };
  }
  return {
    image: io.image,
    close: io.close,
    async run(action, data, lang) {
      const { file, directory, save, t } = dialogs(win, lang);
      switch (action) {
        case "changeFolder": {
          if (workName) throw Error(t("请先关闭当前任务包", "Close the package first"));
          const path = await directory(t("选择本机工作目录", "Choose a workspace"));
          if (!path) return;
          const next = await library(path);
          atomicWrite(config, JSON.stringify(path));
          folder = path;
          return next;
        }
        case "folder":
          mkdirSync(folder, { recursive: true });
          {
            const err = await shell.openPath(folder);
            if (err) throw Error(err);
          }
          return;
        case "list":
          return library(folder);
        case "open":
        case "restore":
        case "resume": {
          const paths: string[] = [];
          if (action !== "resume") {
            const original = await file(
              action === "restore"
                ? t("先选择匹配的原任务包", "Choose matching task package")
                : t("打开任务包", "Open task package"),
              ["panotask"],
            );
            if (!original.length) return;
            paths.push(original[0]);
            if (action === "restore") {
              const copy = await file(t("再选择恢复副本", "Choose backup"), ["panobackup"]);
              if (!copy.length) return;
              paths.push(copy[0]);
            }
          }
          const work = await io.call<Work>({
            action: action === "resume" ? "resume" : "import",
            folder,
            data,
            paths,
          });
          workName =
            safeStem(work.manifest.participantId) + "-" + work.manifest.packageId.slice(0, 8);
          return work;
        }
        case "backup":
        case "export": {
          if (!workName) throw Error(t("尚未打开任务包", "No open package"));
          const dest =
            action === "backup"
              ? await save(t("另存恢复副本", "Save recovery copy"), workName, "panobackup")
              : await save(t("导出结果文件", "Export result file"), workName, "panoresult");
          if (dest) return io.call({ action, data, paths: [dest] });
          return;
        }
        case "close":
          await io.call({ action });
          workName = "";
          return;
        case "select":
        case "save":
        case "consent":
        case "skip":
        case "finish":
        case "revise":
        case "cancelRevision":
          return io.call({ action, data });
        default:
          throw Error("未知操作 / Unknown action");
      }
    },
  };
});
