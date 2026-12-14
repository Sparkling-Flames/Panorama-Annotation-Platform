import { join } from "node:path";
import type { ReportInput } from "../contracts.ts";
import { shape } from "../validation/fields.ts";
import { cancelRevision, consent, finish, revise, saveDraft, select, skip } from "../core/work.ts";
import { WorkFile } from "../storage/worker.ts";
import { serve, type Command } from "./channel.ts";

let active: WorkFile | undefined;
export function handleWork({ action, paths = [], folder = "", data }: Command) {
  if (action === "close") {
    active?.close();
    active = undefined;
    return;
  }
  if (action === "image") return active?.image(String(data));
  if (!active) {
    if (action === "list") return WorkFile.list(folder);
    if (action === "resume") {
      if (typeof data !== "string" || !/^work-[a-zA-Z0-9_-]+\.panowork$/.test(data))
        throw Error("本地记录无效 / Invalid local record");
      active = WorkFile.open(join(folder, data));
    } else if (action === "import") {
      active = WorkFile.import(folder, paths[0], paths[1]);
    } else throw Error("请先打开任务包 / Open a task package");
    return active.state;
  }
  const w = active.state;
  switch (action) {
    case "consent":
      active.commit(consent(w));
      break;
    case "select":
      active.commit(select(w, String(data)));
      break;
    case "skip":
      active.commit(skip(w));
      break;
    case "revise":
      active.commit(revise(w));
      break;
    case "cancelRevision":
      active.commit(cancelRevision(w));
      break;
    case "finish":
      active.commit(
        finish(
          w,
          data === undefined ? undefined : shape<ReportInput>(data, "report note", "finish"),
        ),
      );
      break;
    case "save":
      active.commit(saveDraft(w, w.selected, data));
      return;
    case "export":
      active.export(paths[0]);
      return paths[0];
    case "backup":
      active.backup(paths[0], data ? saveDraft(w, w.selected, data) : w);
      return paths[0];
    default:
      throw Error("未知标注操作 / Invalid operation");
  }
  return active.state;
}

serve(handleWork);
