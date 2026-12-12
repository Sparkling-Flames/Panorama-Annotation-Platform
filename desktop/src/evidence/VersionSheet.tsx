import type { teamChanges } from "../consensus/selection.ts";
import type { Input, Exclusion } from "../consensus/types.ts";
import type { Decision } from "../project/decisions.ts";
import type { Row } from "../project/rows.ts";
import { targetLabel } from "../spaces.ts";
import { Modal, type Text } from "../ui/common.tsx";

type Props = {
  decision: Decision;
  rows: Row[];
  t: Text;
  updates: ReturnType<typeof teamChanges>;
  close: () => void;
};

export function VersionSheet({ decision, rows, t, updates, close }: Props) {
  const { algorithm: c, expert } = decision;
  const jobs = new Map(rows.map((row) => [row.task.taskId, row.task]));
  const saved = [...c.inputs, ...c.excluded];
  const assigned = new Set(saved.map((i) => i.assignmentId));
  const added = [...updates.changes.values()].filter((i) => !assigned.has(i.assignmentId));
  const basis =
    expert.basis === "algorithm"
      ? t("算法候选", "Algorithm")
      : expert.basis === "adjusted"
        ? t("调整后候选", "Adjusted")
        : (c.inputs.find((i) => i.recordId === expert.basis)?.participantId ?? t("未决", "Open"));
  const reason = (i: Input | Exclusion) => t(...(i.reason.split(" / ") as [string, string]));
  const status = (i: Input | Exclusion) => (
    <>
      {"code" in i ? reason(i) : t("纳入", "Included")}
      <small title={i.recordId}>{i.recordId ? " · " + i.recordId.slice(0, 8) : ""}</small>
    </>
  );
  const target = (i: Input | Exclusion) =>
    i.expertTarget === undefined
      ? t("沿用自报", "As reported")
      : i.expertTarget === "unclear"
        ? t("未分类", "Unclassified")
        : i.expertTarget === "unsuitable"
          ? t("不适用", "Unsuitable")
          : targetLabel(jobs.get(i.expertTarget)!);
  const reported = (i: Input | Exclusion) =>
    !i.actual
      ? "—"
      : i.actual === "specified"
        ? t("按指定", "Assigned")
        : i.actual === "other"
          ? i.actualSpaceKey
          : i.actual === "unclear"
            ? t("未分类", "Unclassified")
            : t("不适用", "Unsuitable");
  return (
    <Modal t={t} title={t("版本依据", "Version details")} wide onClose={close}>
      <div className="stack">
        <strong>
          {expert.reviewer} · {t("参考来源", "Source")} · {basis}
        </strong>
        <p>{expert.reason}</p>
        <p className="tip">
          {t("同一条件下，有效人数", "Eligible under the same criteria")} {c.N} → {updates.currentN}
          {" · "}
          {t("新增回件", "New records")} {updates.newRecords}
          {" · "}
          {updates.people.length
            ? t("变化涉及 ", "Changes for ") + updates.people.join(", ")
            : t("分配及回件未变", "No changes")}
          <br />
          {t(
            "首稿后附记录号前八位，悬停查看完整编号。旧版本保持不变。",
            "First submissions show a short ID. Hover for the full ID. The saved review is unchanged.",
          )}
        </p>
        <table className="ev-classify">
          <thead>
            <tr>
              <th>{t("代号 · 发放目标", "Person · Target")}</th>
              <th>{t("自报 → 专家", "Reported → Expert")}</th>
              <th>{t("当时首稿", "Saved first answer")}</th>
              <th>{t("当前首稿", "Current first answer")}</th>
            </tr>
          </thead>
          <tbody>
            {[...saved, ...added].map((i) => {
              const next = updates.changes.get(i.assignmentId);
              return (
                <tr key={i.assignmentId}>
                  <td>
                    {i.participantId} · {targetLabel(jobs.get(i.taskId)!)}
                    <br />
                    <small title={i.assignmentId}>
                      {t("分配 ", "Assignment ")}
                      {i.assignmentId.slice(0, 8)}
                    </small>
                  </td>
                  <td>
                    {reported(i)} → {target(i)}
                  </td>
                  <td>{assigned.has(i.assignmentId) ? status(i) : t("未发放", "Not issued")}</td>
                  <td>{next ? status(next) : t("未变", "Unchanged")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
