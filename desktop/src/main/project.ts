import { start } from "./start.ts";
import { startIO } from "./channel.ts";
import { dialogs, safeStem } from "./dialogs.ts";

start("project", (win) => {
  const io = startIO();
  return {
    image: io.image,
    close: io.close,
    async run(action, data, lang) {
      const { file, directory, save, t } = dialogs(win, lang);
      switch (action) {
        case "create": {
          if (typeof data !== "string" || !data.trim())
            throw Error(t("请输入项目名称", "Enter a project name"));
          const path = await save(t("新建项目", "New project"), safeStem(data), "panoproj");
          if (path) return io.call({ action, data: data.trim(), paths: [path] });
          return;
        }
        case "open":
        case "addImages":
        case "receive": {
          const paths =
            action === "open"
              ? await file(t("打开项目", "Open project"), ["panoproj"])
              : action === "addImages"
                ? await file(t("选择全景图", "Choose panoramas"), ["jpeg", "jpg", "png"], true)
                : await file(t("批量收回结果", "Import results"), ["panoresult"], true);
          if (paths.length) return io.call({ action, paths });
          return;
        }
        case "issue":
        case "feedback":
        case "resend": {
          const folder = await directory(
            t("选择存放个人任务包的文件夹", "Choose a folder for task packages"),
          );
          if (folder) return io.call({ action, data, folder });
          return;
        }
        case "reviews": {
          const dest = await save(
            t("导出多人复核", "Export structural reviews"),
            "PanoReviews",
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
                  "PanoProject-backup",
                  "panoproj",
                )
              : action === "csv"
                ? await save(t("导出进度表", "Export progress"), "PanoProgress", "csv")
                : await save(t("导出个人答卷", "Export responses"), "PanoResponses", "json");
          if (dest) return io.call({ action, data, paths: [dest] });
          return;
        }
        case "close":
        case "compare":
        case "saveReview":
        case "resolve":
        case "disable":
          return io.call({ action, data });
        default:
          throw Error("未知操作 / Unknown action");
      }
    },
  };
});
