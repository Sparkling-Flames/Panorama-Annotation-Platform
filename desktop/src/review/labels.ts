import type { Job, Receipt, Revision } from "../contracts.ts";
import type { FitHistory, Preview, PreviewAction } from "../model.ts";
import type { Text } from "../ui/common.tsx";
import { reportLabel } from "../ui/report.ts";
import { previewUsage, type Method } from "../project/method.ts";

export function reasonLabel(reason: string, t: Text) {
  const [zh, en = zh] = reason.split(" / ");
  return t(zh, en);
}

export function methodOptions(t: Text): Record<Method, string> {
  return {
    manual: t("纯手工", "Manual"),
    model: t("半自动（模型预标注）", "Model pre-label"),
    tools: t("手工＋工具", "Manual + tools"),
    oos: t("OOS（方式未明）", "OOS · unspecified"),
    unknown: t("方式未明", "Unknown method"),
  };
}

export function methodLabel(method: Method, t: Text) {
  return methodOptions(t)[method];
}

type Usage = ReturnType<typeof previewUsage> & { blockedFits?: number };

export function toolHistory(history: FitHistory | Usage, t: Text) {
  const { blockedFits } = history;
  const { shown, accepted } = "previews" in history ? previewUsage(history.previews) : history;
  const status = accepted ? t("采用过", "Accepted before") : t("仅预览", "Preview only");
  if (blockedFits) {
    const blocked = t(`未生成建议 ${blockedFits} 次`, `No proposal · ${blockedFits}`);
    return shown ? status + " · " + blocked : blocked;
  }
  if (shown) return status;
  return blockedFits === 0
    ? t("未尝试规整", "No fit requested")
    : t("未展示建议", "No proposal shown");
}

export function actionName(action: PreviewAction, t: Text) {
  return {
    shown: t("已展示", "Shown"),
    dismissed: t("已放弃", "Dismissed"),
    invalidated: t("已失效", "Invalidated"),
    interrupted: t("已中断", "Interrupted"),
    accepted: t("已采用", "Accepted"),
    undone: t("已撤销", "Undone"),
    redone: t("已重做", "Redone"),
  }[action];
}

export function decision(preview: Preview, t: Text) {
  return actionName(preview.actions.at(-1)!, t);
}

export function kind(rev: Revision, t: Text) {
  if (rev.sourceRevisionId)
    return rev.parentId ? t("返工修订", "Rework edit") : t("返工首版", "Rework");
  return rev.parentId ? t("自主修订", "Revision") : t("首答", "Initial");
}

export function receiptLabel(r: Receipt, t: Text) {
  const id = r.recordId.length > 16 ? r.recordId.slice(0, 8) : r.recordId;
  return kind(r.revision, t) + " · " + id;
}

export function target(rev: Revision, t: Text, group?: Job[]) {
  if (rev.report) return reportLabel(rev.report, t);
  if (rev.actual === "specified") return t("按指定目标", "As assigned");
  if (rev.actual === "other") {
    const space = group?.find((j) => j.space?.key === rev.actualSpaceKey)?.space;
    return t("实际画了 ", "Drew ") + rev.actualSpaceKey + (space ? " · " + space.label : "");
  }
  if (rev.actual === "unclear") return t("目标不明", "Unclear target");
  return t("结构不适用", "Unsuitable geometry");
}

export function duration(rev: Revision, t: Text) {
  const sessions = rev.effort.sessions;
  if (!sessions.length) return t("无计时记录", "Not timed");
  return elapsed(sessions.reduce((sum, s) => sum + s.activeMs, 0));
}

export function elapsed(ms?: number) {
  if (ms === undefined) return "—";
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}
