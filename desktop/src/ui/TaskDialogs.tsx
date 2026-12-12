import type { Draft, Submission, Work, WorkItem } from "../contracts.ts";
import type { Lang } from "../model.ts";
import { stateOf } from "../core/work.ts";
import { pending } from "../core/history.ts";
import { validateRing } from "../geometry/index.ts";
import { AlertTriangle, Check, CircleCheck, Download, Pencil, TimerReset } from "lucide-react";
import { Modal, Thumbnail, type Text } from "./common.tsx";

export function progress(item: WorkItem, t: Text) {
  return {
    pending: t("待作答", "Not started"),
    skipped: t("暂跳", "Skipped"),
    draft: t("草稿", "Draft"),
    final: t("已定稿", "Final"),
    revising: t("修订中", "Revising"),
  }[stateOf(item)];
}
function completionLabel(value: Submission["outcome"], t: Text) {
  return {
    complete: t("完整", "Complete"),
    partial: t("部分", "Partial"),
    unable: t("无法绘制", "Unable to draw"),
  }[value];
}
function targetLabel(value: Submission["actual"], t: Text) {
  return {
    specified: t("指定的空间", "Specified room"),
    unclear: t("目标不明确", "Target is unclear"),
    unsuitable: t("空间结构不适用", "Unsupported room structure"),
  }[value];
}
export function versionLabel(answer: Submission, version: number, t: Text) {
  return ["v" + version, completionLabel(answer.outcome, t), targetLabel(answer.actual, t)].join(
    " · ",
  );
}
type DialogBase = { t: Text; onClose: () => void };
export function FinishDialog({
  t,
  lang,
  target,
  version,
  draft,
  update,
  onClose,
  finish,
}: DialogBase & {
  lang: Lang;
  target: string;
  version: number;
  draft: Draft;
  update: (change: Partial<Draft>) => void;
  finish: () => void;
}) {
  if (pending(draft.drawing))
    return (
      <Modal
        t={t}
        title={t("请先处理规整建议", "Review the proposed fit first")}
        onClose={onClose}
        footer={
          <button className="btn primary" onClick={onClose}>
            {t("返回处理建议", "Back to suggestion")}
          </button>
        }
      >
        <p>
          {t(
            "当前规整建议仍在预览。请在规整面板选择「采用建议」或「放弃」，再检查并定稿。",
            "The proposed fit is still a preview. Choose Apply fit or Discard in the fit panel before finalizing.",
          )}
        </p>
      </Modal>
    );
  const issues = validateRing(draft.drawing.ring);
  const required = draft.outcome !== "complete" || draft.actual !== "specified";
  const canFinish =
    (!required || draft.note.trim()) && (draft.outcome !== "complete" || !issues.length);
  const first = !draft.parentId;
  return (
    <Modal
      t={t}
      onClose={onClose}
      title={t("检查并定稿", "Review and finalize")}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t("保留草稿，稍后继续", "Keep draft")}
          </button>
          <button className="btn primary" disabled={!canFinish} onClick={finish}>
            <Check />
            {draft.outcome === "partial"
              ? t("按部分作答定稿", "Finalize partial")
              : draft.outcome === "unable"
                ? t("确认无法绘制", "Confirm unable to draw")
                : t("确认定稿", "Finalize")}
          </button>
        </>
      }
    >
      <div className="stack sheet-form">
        <div className="review-version">
          <b>{target}</b>
          <span>{versionLabel(draft, version, t)}</span>
        </div>
        <div className="inline">
          <b>
            {draft.drawing.ring.pairs.length} {t("个墙角", "corners")}
          </b>
          <span className="muted">
            {draft.drawing.ring.closed
              ? t("轮廓已闭合", "Closed outline")
              : t("轮廓未闭合", "Open outline")}
          </span>
        </div>
        <label className="form-field">
          {t("实际目标", "Actual target")}
          <select
            className="field"
            value={draft.actual}
            onChange={(e) => update({ actual: e.target.value as Draft["actual"] })}
          >
            {(["specified", "unclear", "unsuitable"] as const).map((value) => (
              <option key={value} value={value}>
                {targetLabel(value, t)}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="outcomes">
          <legend>{t("完成程度", "Completion")}</legend>
          {(["complete", "partial", "unable"] as const).map((value) => (
            <label className="check" key={value}>
              <input
                type="radio"
                name="outcome"
                value={value}
                checked={draft.outcome === value}
                onChange={() => update({ outcome: value })}
              />
              {completionLabel(value, t)}
            </label>
          ))}
        </fieldset>
        {issues.length > 0 && draft.outcome === "complete" && (
          <div className="tip warn">
            <b>{t("还不能按完整作答定稿", "Cannot finalize as complete yet")}</b>
            {issues.slice(0, 3).map((x, i) => (
              <div key={i}>{x[lang]}</div>
            ))}
            <div>
              {t(
                "可返回修改，或选「部分」并说明原因。",
                "Edit the outline, or select Partial and explain why.",
              )}
            </div>
          </div>
        )}
        <label className="form-field">
          {required
            ? t("说明原因（必填）", "Reason (required)")
            : t("备注（可选）", "Notes (optional)")}
          <textarea
            className="field"
            maxLength={4000}
            rows={2}
            value={draft.note}
            onChange={(e) => update({ note: e.target.value })}
          />
        </label>
        <p className="hint">
          {first
            ? t(
                "首次定稿将永久保留，之后补画会形成修订版。定稿只保存在本机，还需导出交回。",
                "The first final version is kept. Later edits create revisions. Export to return your work.",
              )
            : t(
                "将保留原版本并生成一次修订。请记得重新导出。",
                "This adds a new revision. Export again when ready.",
              )}
        </p>
      </div>
    </Modal>
  );
}

export function TaskList({
  work,
  t,
  onClose,
  select,
  exporting,
  save,
}: DialogBase & {
  work: Work;
  select: (id: string) => void;
  exporting: boolean;
  save: () => void;
}) {
  const tasks = work.manifest.tasks;
  const ready = tasks.filter((j) => work.items[j.id].revisions.length > 0);
  const revising = ready.filter((j) => work.items[j.id].draft);
  return (
    <Modal
      t={t}
      title={exporting ? t("导出结果", "Export results") : t("任务列表", "Tasks")}
      onClose={onClose}
      footer={
        exporting ? (
          <>
            <button className="btn" onClick={onClose}>
              {t("返回", "Back")}
            </button>
            <button className="btn primary" onClick={save} disabled={!ready.length}>
              <Download />
              {t("保存结果文件", "Save result file")}
            </button>
          </>
        ) : null
      }
    >
      <div className="stack">
        <div className="inline">
          <b>
            {t("可交回", "Ready")} {ready.length} / {tasks.length}
          </b>
          <span className="muted">
            {t("待办", "To do")} {tasks.length - ready.length} · {t("修订中", "Revising")}{" "}
            {revising.length}
          </span>
        </div>
        {exporting && (
          <div className="tip">
            {t(
              "包含本包已定稿的全部版本和待办状态。下方显示最新定稿的完成程度和实际目标。草稿仅保留在本机。",
              "Includes all final versions and pending states. Completion and target refer to the latest final version. Drafts stay on this computer.",
            )}
            <br />
            {t(
              "导出后请自行将 .panoresult 文件交回发放人。",
              "Send the .panoresult file to your organizer yourself.",
            )}
          </div>
        )}
        <div className="task-scroll">
          {tasks.map((j, i) => {
            const item = work.items[j.id];
            const latest = item.revisions.at(-1);
            const prefix = exporting
              ? item.revisions.length > 1
                ? t("交回 v1 至 ", "Returning v1 through ")
                : t("交回 ", "Returning ")
              : item.draft
                ? t("上次定稿 ", "Last final ")
                : "";
            return (
              <button
                key={j.id}
                className={"task-line" + (work.selected === j.id ? " here" : "")}
                onClick={() => select(j.id)}
              >
                <span>{String(i + 1).padStart(2, "0")}</span>
                <Thumbnail id={j.media.id} />
                <b className="clip" title={j.target}>
                  {j.target}
                </b>
                <span className="task-state">
                  <span>{progress(item, t)}</span>
                  {latest && (
                    <small>
                      {prefix}
                      {versionLabel(latest, item.revisions.length, t)}
                    </small>
                  )}
                </span>
                {item.draft ? <Pencil /> : item.revisions.length ? <CircleCheck /> : <TimerReset />}
              </button>
            );
          })}
        </div>
        {exporting && !ready.length && (
          <div className="inline">
            <AlertTriangle size={16} />
            {t("请先完成至少一项定稿。", "Finalize at least one task first.")}
          </div>
        )}
      </div>
    </Modal>
  );
}
