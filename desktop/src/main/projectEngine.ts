import { copyFileSync, constants } from "node:fs";
import type { FeedbackPlan, IssuePlan } from "../contracts.ts";
import { compare } from "../consensus/index.ts";
import { rows } from "../project/rows.ts";
import type { ReviewPlan } from "../project/decisions.ts";
import { ProjectFile } from "../storage/project.ts";
import { serve, type Command } from "./channel.ts";

let active: ProjectFile | undefined;

export function handleProject({ action, data, paths = [], folder }: Command) {
  if (action === "image") return active?.image(String(data));
  if (action === "close") {
    active?.close();
    active = undefined;
    return;
  }
  if (!active) {
    if (action === "create") active = ProjectFile.create(paths[0], String(data));
    else if (action === "open") active = ProjectFile.open(paths[0]);
    else throw Error("请先打开项目 / Open a project");
    return { project: active.state, path: active.path };
  }
  let report: unknown;
  switch (action) {
    case "addImages":
      report = active.addImages(paths);
      break;
    case "issue":
      report = active.issue(data as IssuePlan, folder!);
      break;
    case "feedback":
      report = active.feedback(data as FeedbackPlan, folder!);
      break;
    case "resend":
      report = active.resend(String(data), folder!);
      break;
    case "receive":
      report = active.receive(paths);
      break;
    case "disable": {
      const { assignmentId, disabled } = data as { assignmentId: string; disabled: boolean };
      active.disable(assignmentId, disabled);
      break;
    }
    case "resolve": {
      const { assignmentId, recordId, reason } = data as {
        assignmentId: string;
        recordId: string;
        reason: string;
      };
      active.resolve(assignmentId, recordId, reason);
      break;
    }
    case "compare": {
      const { taskId, filter } = data as Pick<ReviewPlan, "taskId" | "filter">;
      return compare(rows(active.state), taskId, filter);
    }
    case "saveReview":
      report = active.saveReview(data as ReviewPlan);
      break;
    case "reviews":
    case "csv":
    case "json":
      active.export(paths[0], action, data as string | undefined);
      report = paths[0];
      break;
    case "backup": {
      const path = active.path;
      active.close();
      active = undefined;
      try {
        copyFileSync(path, paths[0], constants.COPYFILE_EXCL);
        ProjectFile.open(paths[0]).close();
        report = paths[0];
      } finally {
        active = ProjectFile.open(path);
      }
      break;
    }
    default:
      throw Error("未知项目操作 / Invalid project operation");
  }
  return { project: active.state, path: active.path, report };
}
serve(handleProject);
