import { useState } from "react";
import { Eye, SlidersHorizontal } from "lucide-react";
import type { Comparison, Filter } from "../consensus/types.ts";
import type { Job } from "../contracts.ts";
import type { Row } from "../project/rows.ts";
import { targetLabel } from "../spaces.ts";
import { methodLabel } from "../review/labels.ts";
import type { Method } from "../project/method.ts";
import { Modal, type Text } from "../ui/common.tsx";

function exposure(filter: Filter, t: Text) {
  return filter.exposure === "repeat"
    ? t("重复接触", "Prior work")
    : filter.exposure === "unknown"
      ? t("接触未知", "Unknown exposure")
      : t("独立首答", "Independent");
}

export function ReviewOptions({
  c,
  rows,
  job,
  t,
  close,
  apply,
}: {
  c: Comparison;
  rows: Row[];
  job: Job;
  t: Text;
  close: () => void;
  apply: (filter: Filter) => void;
}) {
  const [filter, set] = useState(c.filter);
  const [included, select] = useState(
    new Set(c.filter.assignmentIds ?? [...c.inputs, ...c.excluded].map((i) => i.assignmentId)),
  );
  const { assignmentIds, targets, reason, ...rest } = filter;
  const restricted = !!filter.exposure && filter.exposure !== "independent";
  const jobs = new Map(
    rows
      .filter(
        (r) =>
          !r.task.source &&
          (r.task.taskId === job.taskId ||
            (job.space && job.space.groupId === r.task.space?.groupId)),
      )
      .map((r) => [r.task.id, r.task]),
  );
  const scopes = Array.from(new Map(Array.from(jobs.values(), (j) => [j.taskId, j])).values());
  const people = [...c.inputs, ...c.excluded].filter((i) => jobs.has(i.assignmentId));
  function classify(record: string, target: string) {
    const choices = { ...targets };
    if (target) choices[record] = target;
    else delete choices[record];
    set({ ...filter, targets: choices });
  }
  function submit() {
    apply({
      ...rest,
      ...(targets && Object.keys(targets).length ? { targets } : {}),
      ...(restricted ? { reason: reason!.trim() } : {}),
      ...(!people.every((i) => included.has(i.assignmentId))
        ? { assignmentIds: [...included].filter((id) => jobs.has(id)) }
        : {}),
    });
  }
  return (
    <Modal
      t={t}
      title={t("复核条件", "Review criteria")}
      wide
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={() => apply({})}>
            {t("恢复默认", "Reset")}
          </button>
          <button className="btn primary" onClick={submit} disabled={restricted && !reason?.trim()}>
            {t("按条件比较", "Compare")}
          </button>
        </>
      }
    >
      <div className="stack">
        <p>
          {job.target} · {job.instruction || t("未附说明", "No instructions")}
        </p>
        <div className="ev-filters">
          <label>
            {t("接触历史", "Prior exposure")}
            <select
              className="field"
              value={filter.exposure ?? "independent"}
              onChange={(e) => set({ ...filter, exposure: e.target.value as Filter["exposure"] })}
            >
              <option value="independent">{t("独立首答", "Independent")}</option>
              <option value="repeat">{t("重复接触", "Prior work")}</option>
              <option value="unknown">{t("接触未知", "Unknown exposure")}</option>
            </select>
          </label>
          {job.assist && (
            <label>
              {t("曼哈顿建议", "Manhattan assistance")}
              <select
                className="field"
                value={filter.assist ?? "all"}
                onChange={(e) => set({ ...filter, assist: e.target.value as Filter["assist"] })}
              >
                <option value="all">{t("不限", "All")}</option>
                <option value="unseen">{t("未展示", "Unseen")}</option>
                <option value="shown">{t("展示过（含采用）", "Shown, including accepted")}</option>
                <option value="accepted">
                  {t("采用过（含撤销）", "Accepted, including undone")}
                </option>
              </select>
            </label>
          )}
          {restricted && (
            <label>
              {t("另行比较的理由", "Reason for separate comparison")}
              <input
                className="field"
                value={reason ?? ""}
                onChange={(e) => set({ ...filter, reason: e.target.value })}
              />
            </label>
          )}
        </div>
        <p className="tip">
          {t(
            "勾选只决定候选范围。系统仍按首版、目标、接触历史和几何判定资格。专家改判单独保存，同人指向同一目标时请只勾一份。",
            "Selections remain subject to first-version, target, exposure and geometry checks. Classifications are separate from the originals. Select one submission per person and target.",
          )}
        </p>
        <table className="ev-classify">
          <thead>
            <tr>
              <th>{t("候选人", "Participant")}</th>
              <th>{t("发放目标", "Assigned")}</th>
              <th>{t("首版自报", "Reported")}</th>
              <th>{t("专家判定", "Expert classification")}</th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => {
              const name = p.participantId + " · " + targetLabel(jobs.get(p.assignmentId)!);
              const record = p.recordId;
              return (
                <tr key={p.assignmentId}>
                  <td>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={included.has(p.assignmentId)}
                        aria-label={name}
                        onChange={(e) => {
                          const next = new Set(included);
                          if (e.target.checked) next.add(p.assignmentId);
                          else next.delete(p.assignmentId);
                          select(next);
                        }}
                      />
                      {p.participantId}
                    </label>
                    <small>{p.batchId.slice(0, 8)}</small>
                  </td>
                  <td>{targetLabel(jobs.get(p.assignmentId)!)}</td>
                  <td>
                    {!p.actual
                      ? "—"
                      : p.actual === "specified"
                        ? t("按指定目标", "As assigned")
                        : p.actual === "other"
                          ? t("画了 ", "Drew ") + p.actualSpaceKey
                          : p.actual === "unclear"
                            ? t("不明确", "Unclear")
                            : t("不适用", "Unsuitable")}
                  </td>
                  <td>
                    {record && p.actual !== "unsuitable" ? (
                      <select
                        className="field"
                        aria-label={t("改判 ", "Classify ") + name}
                        value={targets?.[record] ?? ""}
                        onChange={(e) => classify(record, e.target.value)}
                      >
                        <option value="">{t("沿用自报", "As reported")}</option>
                        {scopes.map((s) => (
                          <option key={s.taskId} value={s.taskId}>
                            {targetLabel(s)}
                          </option>
                        ))}
                        <option value="unclear">{t("未分类", "Unclassified")}</option>
                        <option value="unsuitable">{t("不适用", "Unsuitable")}</option>
                      </select>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

export function TeamList({
  method,
  c,
  byTask,
  t,
  person,
  onPerson,
  open,
  options,
}: {
  c: Comparison;
  byTask: ReadonlyMap<string, Job>;
  method: Method;
  t: Text;
  person: string;
  onPerson: (id: string) => void;
  open: (assignment: string, record?: string) => void;
  options?: () => void;
}) {
  const condition = c.filter.assist;
  const counted = new Set(c.inputs.map((i) => i.participantId));
  const outside = new Set(c.excluded.map((i) => i.participantId).filter((id) => !counted.has(id)));
  return (
    <aside className="ev-team">
      <div className="ev-team-head">
        <div className="ev-line">
          <b>
            {exposure(c.filter, t)} · {c.N} {t("人", "people")}
          </b>
          {options && (
            <button
              className="icon-btn"
              title={t("复核条件", "Review criteria")}
              aria-label={t("复核条件", "Review criteria")}
              onClick={options}
            >
              <SlidersHorizontal />
            </button>
          )}
        </div>
        <span>
          {c.policy.purpose === "trial" ? t("试标", "Trial") : t("正式", "Formal")} ·{" "}
          {methodLabel(method, t)}
          {c.policy.assist &&
            condition &&
            condition !== "all" &&
            " · " +
              (condition === "unseen"
                ? t("未看建议", "Unseen")
                : condition === "shown"
                  ? t("看过建议", "Seen")
                  : t("采用过", "Accepted"))}
        </span>
        {c.filter.reason && <p>{c.filter.reason}</p>}
      </div>
      <div className="ev-people">
        {c.N >= 3 && (
          <button className="ev-team-all" aria-pressed={!person} onClick={() => onPerson("")}>
            {t("汇总视图", "Group view")} · {c.groups.filter((g) => g.selected).length}{" "}
            {t("角入选", "selected")}
          </button>
        )}
        {c.inputs.map((item) => (
          <div
            className="ev-person"
            key={item.recordId}
            data-active={person === item.participantId}
          >
            <button
              className="ev-show"
              title={item.participantId + " · " + item.recordId}
              onClick={() => onPerson(item.participantId)}
            >
              <b className="clip">{item.participantId}</b>
              <small>
                {item.ring.pairs.length} {t("角", "corners")} ·{" "}
                {item.accepted
                  ? t("采用过", "Accepted")
                  : item.shown
                    ? t("看过建议", "Seen")
                    : method === "tools"
                      ? t("未看建议", "Unseen")
                      : methodLabel(method, t)}
                {item.expertTarget && t(" · 改判", " · Classified")}
              </small>
            </button>
            <button
              className="icon-btn"
              aria-label={t("查看首答 ", "First answer ") + item.participantId}
              title={t("查看首版和原始点", "Inspect original")}
              onClick={() => open(item.assignmentId, item.recordId)}
            >
              <Eye />
            </button>
          </div>
        ))}
        <details open={c.N < 3 && !!c.excluded.length}>
          <summary>
            {t("未纳入", "Excluded")} · {outside.size} {t("人", "people")} / {c.excluded.length}{" "}
            {t("项", "items")}
          </summary>
          {c.excluded.map((item) => {
            const target = targetLabel(byTask.get(item.taskId)!);
            return (
              <button
                className="ev-excluded"
                key={item.assignmentId}
                title={target + " · " + item.assignmentId}
                disabled={!item.recordIds.length}
                onClick={() =>
                  open(
                    item.assignmentId,
                    item.recordId ?? item.selectedRecordId ?? item.recordIds[0],
                  )
                }
              >
                <b className="clip">
                  {item.participantId} · {item.batchId.slice(0, 6)}
                </b>
                <small className="clip">{target}</small>
                <small>{t(...(item.reason.split(" / ") as [string, string]))}</small>
              </button>
            );
          })}
        </details>
      </div>
      <div className="ev-footnote">
        {t("同人、同目标只计首版。", "One first version per person and target.")}
        <br />
        {c.algorithm.version} · {t("半数及以上入选", "At least half")}
      </div>
    </aside>
  );
}
