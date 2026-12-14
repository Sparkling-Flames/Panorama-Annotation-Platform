import { app, shell } from "electron";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { ProjectLibrary } from "../storage/library.ts";
import type { Project } from "../project/model.ts";
import { start } from "./start.ts";
import { startIO } from "./channel.ts";
import { dialogs, safeStem } from "./dialogs.ts";

start("project", (win) => {
  const io = startIO();
  const library = new ProjectLibrary(app.getPath("userData"));
  return {
    image: io.image,
    close: io.close,
    async run(action, data, lang) {
      const { file, directory, save, t } = dialogs(win, lang);
      const { root, recent } = library.settings;
      const backupRoot = library.backupRoot;
      const open = async (path: string, create?: string) => {
        const session = await io.call<{ project: Project; path: string }>({
          action: create ? "create" : "open",
          data: create,
          paths: [path],
        });
        try {
          library.remember(path);
        } catch (error) {
          return {
            ...session,
            warning:
              t("无法记录最近项目", "Could not save recent projects") + " · " + String(error),
          };
        }
        return session;
      };
      const destination = (name: string, kind?: "backup" | "export") =>
        join(library.folder(kind) ?? "", name);
      switch (action) {
        case "library":
          return library.settings;
        case "setRoot": {
          const dir = await directory(t("选择数据目录", "Choose data folder"), root);
          if (dir) library.changeRoot(dir);
          return library.settings;
        }
        case "showRoot": {
          const dir = library.folder();
          const error = dir
            ? await shell.openPath(dir)
            : t("数据目录不可用", "Data folder unavailable");
          if (error) throw Error(error);
          return;
        }
        case "forget":
          library.forget(String(data));
          return library.settings;
        case "recent": {
          if (typeof data !== "string" || !recent.includes(data) || !existsSync(data))
            throw Error(
              t(
                "原文件已移动或不可用，请用「打开项目」重新选择。",
                "File unavailable. Use Open project to locate it.",
              ),
            );
          return open(data);
        }
        case "storage":
          return io.call({ action, backupRoot });
        case "recover":
        case "restoreCopy": {
          const source =
            action === "recover"
              ? await file(
                  t("选择自动备份", "Choose snapshot"),
                  ["panosnapshot"],
                  false,
                  backupRoot,
                )
              : [];
          if (action === "recover" && !source.length) return;
          const dest = await save(
            t("另存恢复副本", "Restore as a new file"),
            destination("PanoProject-restored"),
            "panoproj",
          );
          if (dest) return io.call({ action, paths: [...source, dest], data, backupRoot });
          return;
        }
        case "create": {
          if (typeof data !== "string" || !data.trim())
            throw Error(t("请输入项目名称", "Enter a project name"));
          const path = await save(
            t("新建项目", "New project"),
            destination(safeStem(data)),
            "panoproj",
          );
          if (path) return open(path, data.trim());
          return;
        }
        case "open": {
          const [path] = await file(t("打开项目", "Open project"), ["panoproj"], false, root);
          if (path) return open(path);
          return;
        }
        case "addGT": {
          const paths = await file(t("导入原始 GT", "Import original GT"), ["json"], false);
          if (paths.length) return io.call({ action, paths, backupRoot });
          return;
        }
        case "addRGBD":
        case "addImages":
        case "receive": {
          const paths =
            action === "addRGBD"
              ? await file(
                  t(
                    "选 Stanford 全景 RGB，自动读取同级 depth 目录",
                    "Select Stanford RGB panoramas with sibling depth folder",
                  ),
                  ["png"],
                  true,
                )
              : action === "addImages"
                ? await file(t("选择全景图", "Choose panoramas"), ["jpeg", "jpg", "png"], true)
                : await file(
                    t("批量收回结果", "Import results"),
                    ["panoresult"],
                    true,
                    library.folder("receive"),
                  );
          if (paths.length) return io.call({ action, paths, backupRoot });
          return;
        }
        case "issue":
        case "feedback":
        case "resend": {
          const folder = await directory(
            t("选择存放个人任务包的文件夹", "Choose a folder for task packages"),
            library.folder("issue"),
          );
          if (folder) return io.call({ action, data, folder, backupRoot });
          return;
        }
        case "final": {
          const dest = await save(
            t("导出所选专家定稿", "Export selected final"),
            destination("PanoFinal-" + String(data).slice(0, 8), "export"),
            "json",
          );
          if (dest) return io.call({ action, data, paths: [dest] });
          return;
        }
        case "quality":
        case "reviews": {
          const quality = action === "quality";
          const dest = await save(
            quality
              ? t("导出全项目质量复核", "Export project quality review")
              : t("导出多人复核", "Export structural reviews"),
            destination(quality ? "PanoQuality" : "PanoReviews", "export"),
            "json",
          );
          if (dest) return io.call({ action, paths: [dest] });
          return;
        }
        case "backup":
        case "csv":
        case "json": {
          const dest =
            action === "backup"
              ? await save(
                  t("备份到新文件", "Back up to a new file"),
                  destination("PanoProject-backup", "backup"),
                  "panoproj",
                )
              : action === "csv"
                ? await save(
                    t("导出进度表", "Export progress"),
                    destination("PanoProgress", "export"),
                    "csv",
                  )
                : await save(
                    t("导出个人答卷", "Export responses"),
                    destination("PanoResponses", "export"),
                    "json",
                  );
          if (dest) return io.call({ action, data, paths: [dest] });
          return;
        }
        case "close":
        case "qualityStep":
        case "compare":
        case "saveReview":
        case "resolve":
        case "disable":
          return io.call({ action, data, backupRoot });
        default:
          throw Error("未知操作 / Unknown action");
      }
    },
  };
});
