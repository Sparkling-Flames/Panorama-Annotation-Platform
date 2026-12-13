import { useState } from "react";
import { Eye, PackageOpen, SlidersHorizontal } from "lucide-react";
import { targetLabel } from "../spaces.ts";
import type { Project } from "../project/model.ts";
import type { Row } from "../project/index.ts";
import { isReplay, methodOf } from "../project/method.ts";
import { methodOptions } from "../review/labels.ts";
import { completionLabel, Modal, Thumbnail, type Text } from "./common.tsx";

export function countAssignments(rows: Row[]) {
  const valid = rows.filter((r) => !r.task.source && r.status !== "disabled");
  return {
    total: valid.length,
    received: valid.filter((r) => r.status === "received").length,
    pending: valid.filter((r) => r.status === "pending" || r.status === "reported").length,
    conflicts: rows.filter((r) => r.status === "conflict").length,
    returned: rows.filter((r) => r.task.source).length,
    review: rows.filter((r) => r.receipts.length && r.status !== "disabled").length,
  };
}
export const emptyFilters = { person: "", batch: "", asset: "", method: "", status: "" };
type Props = {
  project: Project;
  rows: Row[];
  filters: typeof emptyFilters;
  onFilter: (filters: typeof emptyFilters) => void;
  t: Text;
  review: (id: string) => void;
  resend: (packageId: string) => void;
  toggle: (id: string, disabled: boolean) => void;
};
export function Assignments({
  project,
  rows,
  filters,
  onFilter,
  t,
  review,
  resend,
  toggle,
}: Props) {
  const { person, batch, asset, method, status } = filters;
  const methods = methodOptions(t);
  const [detail, setDetail] = useState<Row>();
  const replay = detail && isReplay(detail.manifest);
  const opts = {
    pending: t("未回传", "No return"),
    reported: t("报告未完成", "Reported unfinished"),
    conflict: t("待处理", "Conflict"),
    disabled: t("已停用", "Disabled"),
    received: t("已收到", "Received"),
  };
  const batches = Array.from(new Set(project.packages.map((m) => m.batchId)));
  const people = Array.from(new Set(project.packages.map((m) => m.participantId)));
  const assets = new Map(project.assets.map((a) => [a.id, a]));
  const filtered = rows.filter(
    (r) =>
      (!person || r.manifest.participantId === person) &&
      (!batch || r.manifest.batchId === batch) &&
      (!asset || r.task.media.id === asset) &&
      (!method || methodOf(r) === method),
  );
  const shown = filtered.filter(
    (r) =>
      !status ||
      r.status === status ||
      (status === "feedback" && r.task.source) ||
      (status === "review" && r.receipts.length && r.status !== "disabled"),
  );
  const totals = countAssignments(filtered);
  return (
    <>
      <div className="filter-bar assign-filters">
        <SlidersHorizontal size={17} />
        <select
          className="field"
          value={batch}
          aria-label={t("筛选批次", "Filter batch")}
          onChange={(e) => onFilter({ ...filters, batch: e.target.value })}
        >
          <option value="">{t("全部批次", "All batches")}</option>
          {batches.map((b, i) => (
            <option key={b} value={b}>
              {t("批次", "Batch")} {i + 1} · {b.slice(0, 8)}
            </option>
          ))}
        </select>
        <select
          className="field"
          value={person}
          aria-label={t("筛选人员", "Filter participant")}
          onChange={(e) => onFilter({ ...filters, person: e.target.value })}
        >
          <option value="">{t("全部人员", "All people")}</option>
          {people.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <select
          className="field"
          value={asset}
          aria-label={t("筛选图片", "Filter image")}
          onChange={(e) => onFilter({ ...filters, asset: e.target.value })}
        >
          <option value="">{t("全部全景", "All images")}</option>
          {project.assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.id.slice(0, 6)}
            </option>
          ))}
        </select>
        <select
          className="field"
          aria-label={t("筛选标注方式", "Filter annotation method")}
          value={method}
          onChange={(e) => onFilter({ ...filters, method: e.target.value })}
        >
          <option value="">{t("全部标注方式", "All methods")}</option>
          {Object.entries(methods).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="field"
          aria-label={t("筛选状态", "Filter status")}
          value={status}
          onChange={(e) => onFilter({ ...filters, status: e.target.value })}
        >
          <option value="">{t("全部状态", "All states")}</option>
          {Object.entries(opts).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
          <option value="feedback">{t("返工分配", "Feedback rounds")}</option>
          <option value="review">{t("待复核", "For review")}</option>
        </select>
        <span className="hint">
          {t("显示", "Showing")} {shown.length} / {rows.length}
        </span>
      </div>
      <div className="assign-scroll">
        <table className="assignment-table">
          <thead>
            <tr>
              {[
                t("人员 / 批次", "Person / Batch"),
                t("全景 / 目标", "Image / Target"),
                t("标注方式", "Method"),
                t("回收状态", "Return"),
                t("版本", "Versions"),
                t("操作", "Actions"),
              ].map((s) => (
                <th key={s} scope="col">
                  {s}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const m = row.manifest,
                j = row.task;
              return (
                <tr key={j.id}>
                  <td>
                    <b>{m.participantId}</b>
                    <small>
                      {t("批次", "Batch")} {batches.indexOf(m.batchId) + 1} · {t("包", "Pkg")}{" "}
                      {m.packageId.slice(0, 8)}
                    </small>
                  </td>
                  <td>
                    <div className="assignment-image">
                      <Thumbnail id={j.media.id} />
                      <div className="clip" title={assets.get(j.media.id)?.name}>
                        {assets.get(j.media.id)?.name}
                        <small className="clip" title={targetLabel(j)}>
                          {targetLabel(j)} · {j.media.id.slice(0, 6)}
                        </small>
                      </div>
                    </div>
                  </td>
                  <td>
                    {methods[methodOf(row)]}
                    <small>
                      {j.purpose === "trial" ? t("试标", "Trial") : t("正式", "Formal")}
                      {j.source ? t(" · 返工", " · Feedback") : ""}
                    </small>
                  </td>
                  <td>
                    <span className={"receipt-tag " + row.status} title={row.reason}>
                      {opts[row.status]}
                    </span>
                    {row.selected && (
                      <small>
                        {completionLabel(row.selected.revision.outcome, t)}
                        {row.selected.revision.actual !== "specified"
                          ? t(" · 目标待核实", " · Check target")
                          : ""}
                      </small>
                    )}
                  </td>
                  <td>{row.receipts.length}</td>
                  <td>
                    <div className="inline">
                      {!!row.receipts.length && (
                        <button className="link" onClick={() => review(j.id)}>
                          <Eye />
                          {t("查看答卷", "Review")}
                        </button>
                      )}
                      <button className="link muted" onClick={() => setDetail(row)}>
                        {t("分配详情", "Details")}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!shown.length && (
          <div className="empty-rows">
            {rows.length
              ? t("没有符合条件的记录。", "No matches.")
              : t("请先在全景素材中分配任务。", "Assign tasks from Images first.")}
          </div>
        )}
      </div>
      <div className="table-hint">
        <b>{t("按批次、人员、图片和标注方式统计", "By batch, participant, image and method")}</b>
        <span>
          {t("已收", "Received")} {totals.received}/{totals.total}
        </span>
        <span>
          {t("待复核", "For review")} {totals.review}
        </span>
        <span>
          {t("返工", "Feedback")} {totals.returned}
        </span>
      </div>
      <p className="hint">
        {t(
          "已收按有效分配统计，返工、停用和待处理记录单列。离线状态只能以实际回件为准。",
          "Only received files can confirm progress. Feedback, disabled and disputed assignments are separate.",
        )}
      </p>
      {detail && (
        <Modal
          t={t}
          title={t("分配详情", "Assignment details")}
          onClose={() => setDetail(undefined)}
          footer={
            <>
              <button
                className="btn quiet"
                onClick={() => {
                  toggle(detail.task.id, detail.status !== "disabled");
                  setDetail(undefined);
                }}
              >
                {detail.status === "disabled"
                  ? t("恢复分配", "Enable")
                  : t("停用此分配", "Disable assignment")}
              </button>
              {!replay && (
                <button
                  className="btn primary"
                  disabled={detail.status === "disabled"}
                  onClick={() => {
                    resend(detail.manifest.packageId);
                    setDetail(undefined);
                  }}
                >
                  <PackageOpen />
                  {t("重发原包", "Resend package")}
                </button>
              )}
            </>
          }
        >
          <div className="stack">
            <h3>
              {detail.manifest.participantId} · {targetLabel(detail.task)}
            </h3>
            <p>{detail.task.instruction}</p>
            <dl className="assignment-ids">
              <dt>{t("标注方式", "Method")}</dt>
              <dd>{methods[methodOf(detail)]}</dd>
              <dt>{t("包号", "Package")}</dt>
              <dd>{detail.manifest.packageId}</dd>
              <dt>{t("分配", "Assignment")}</dt>
              <dd>{detail.task.id}</dd>
              <dt>{t("任务", "Task")}</dt>
              <dd>{detail.task.taskId}</dd>
            </dl>
            {detail.task.source && (
              <div className="tip">
                {detail.task.source.feedback} ·{" "}
                {detail.receipts.some((r) => r.feedbackOpenedAt)
                  ? t("已报告查看反馈", "Feedback opened")
                  : t("已发放，查看情况未知", "Sent, opening unknown")}
              </div>
            )}
            {detail.reason && <div className="tip warn">{detail.reason}</div>}
            <p className="hint">
              {replay
                ? t(
                    "历史回放仅供本机复核，不能重发或退回修订。新任务请从全景素材另行分配。",
                    "Local replay only. Resend and feedback are unavailable. Assign new tasks from Images.",
                  )
                : t(
                    "重发会导出同一人整份原包。停用只影响项目端的回收状态，无法收回已发出的图片。",
                    "Resending recreates this participant’s full package. Disabling changes import status only. It cannot recall images.",
                  )}
            </p>
          </div>
        </Modal>
      )}
    </>
  );
}
