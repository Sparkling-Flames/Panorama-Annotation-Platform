import { useMemo, useState } from "react";
import { restorations } from "../consensus/restorations.ts";
import { validateRing } from "../geometry/index.ts";
import { ArrowLeft, FilePenLine } from "lucide-react";
import type { Comparison } from "../consensus/types.ts";
import type { Job } from "../contracts.ts";
import { Editor } from "../editor/Editor.tsx";
import type { Drawing, Lang } from "../model.ts";
import type { Decision, ReviewPlan } from "../project/model.ts";
import { media } from "../ui/bridge.ts";
import { Modal, type Text } from "../ui/common.tsx";
import { ReferenceEditor } from "./ReferenceEditor.tsx";
import { FinalPreview } from "./FinalPreview.tsx";

type Props = { job: Job; lang: Lang; t: Text; close: () => void };

export function DecisionSheet({
  start,
  job,
  t,
  lang,
  close,
  original,
  current,
  adjusted,
  inspected,
  submit,
}: Props & {
  start?: { basis: string; edit: boolean };
  original: Comparison;
  current: Comparison;
  adjusted?: Comparison;
  inspected: [string, string][];
  submit: (v: ReviewPlan) => void;
}) {
  const [reviewer, setReviewer] = useState("");
  const [reason, setReason] = useState("");
  const [basis, choose] = useState(start?.basis ?? "");
  const [copy, update] = useState<Drawing>();
  const [restore, selectRestore] = useState("");
  const comparison = basis === "algorithm" ? original : basis === "adjusted" ? adjusted : undefined;
  const choices = useMemo(() => (comparison ? restorations(comparison) : []), [comparison]);
  const option = choices[Number.parseInt(restore, 10)];
  const [editing, edit] = useState(start?.edit ?? false);
  const options = [
    { id: "algorithm", ring: original.ring, label: t("算法轮廓", "Algorithm") },
    {
      id: "adjusted",
      ring: adjusted?.ring,
      label: t("修正对应后的轮廓", "Adjusted correspondence"),
    },
    ...original.inputs.map((p) => ({
      id: p.recordId,
      ring: p.ring,
      label: t("个人首稿 · ", "Original · ") + p.participantId,
    })),
  ].filter((v) => v.ring);
  const source = options.find((o) => o.id === basis);
  const reference = copy?.ring ?? option?.ring ?? source?.ring;
  // A continued edit can undo deletion of the restored corner.
  const restored = option && reference?.pairs.some((p) => p.id === option.id) ? option : undefined;
  const issue = reference && validateRing(reference)[0];
  const blocked = !!issue || !reviewer.trim() || !reason.trim();
  function resetCopy() {
    selectRestore("");
    update(undefined);
  }
  function save(finalize: boolean) {
    submit({
      taskId: job.taskId,
      filter: original.filter,
      reviewer: reviewer.trim(),
      reason: reason.trim(),
      adjustments: adjusted?.adjustments ?? [],
      inspected,
      ...(basis && { basis, reference }),
      ...(copy?.previews.length && { previews: copy.previews }),
      ...(finalize && { finalize: true }),
      ...(restored && {
        restored: { recordId: restored.member.recordId, pairId: restored.member.pair.id },
      }),
    });
  }
  if (editing && reference)
    return (
      <div className="ev-full review-space">
        <ReferenceEditor
          job={job}
          value={reference}
          lang={lang}
          onCancel={() => edit(false)}
          draft={copy}
          allowFit={!!comparison}
          onChange={(ring, drawing) => {
            if (drawing.previews.length || JSON.stringify(ring) !== JSON.stringify(reference))
              update(drawing);
            edit(false);
          }}
        />
      </div>
    );
  return (
    <Modal
      t={t}
      title={start ? t("核对并定稿", "Review and finalize") : t("记录裁决", "Record decision")}
      wide={!!reference}
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={close}>
            {t("取消", "Cancel")}
          </button>
          <button
            className={reference ? "btn" : "btn primary"}
            disabled={blocked}
            onClick={() => save(false)}
          >
            {t("保存复核版本", "Save review")}
          </button>
          {reference && (
            <button className="btn primary" disabled={blocked} onClick={() => save(true)}>
              {t("保存为专家定稿", "Save as final")}
            </button>
          )}
        </>
      }
    >
      <div className={reference ? "ev-decision" : ""}>
        {reference && source?.ring && (
          <FinalPreview
            key={basis + ":" + restore}
            restored={
              restored && comparison?.inputs.find((i) => i.recordId === restored.member.recordId)
            }
            job={job}
            t={t}
            original={original}
            comparison={comparison ?? current}
            source={source.ring}
            label={source.label}
            value={reference}
            record={basis}
          />
        )}
        <div className="stack">
          <p className="tip">
            {original.N} {t("人", "participants")} · {inspected.length}{" "}
            {t("段查证记录", "inspected segments")} · {adjusted?.adjustments?.length ?? 0}{" "}
            {t("次对应调整", "adjustments")}
            <br />
            {t(
              "保存本次输入、算法结果和专家判断。个人答卷保留原样。",
              "Save inputs, algorithm and judgment separately. Personal records stay intact.",
            )}
          </p>
          <label className="form-field">
            {t("复核人代号", "Reviewer code")}
            <input
              className="field"
              data-autofocus
              value={reviewer}
              onChange={(e) => setReviewer(e.target.value)}
            />
          </label>
          <label className="form-field">
            {t("参考轮廓", "Reference outline")}
            <select
              className="field"
              value={basis}
              disabled={!!copy}
              onChange={(e) => {
                choose(e.target.value);
                resetCopy();
              }}
            >
              <option value="">{t("暂时未决 · 仅留证据", "Unresolved · Keep evidence")}</option>
              {options.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          {!!choices.length && (
            <label className="form-field">
              {t("恢复落选角（可选）", "Restore omitted corner (optional)")}
              <select
                className="field"
                value={restored ? restore : ""}
                disabled={!!copy}
                onChange={(e) => selectRestore(e.target.value)}
              >
                <option value="">{t("保留现有角点", "Keep current corners")}</option>
                {choices.map(({ label, after }, i) => (
                  <option key={i} value={i}>
                    {label} · {t("插在第 ", "After corner ")}
                    {after + 1}
                    {t(" 角后", "")}
                  </option>
                ))}
              </select>
            </label>
          )}
          {issue && (
            <div role="alert" className="tip warn">
              {issue[lang]}
            </div>
          )}
          {basis && (
            <button className="btn" onClick={() => edit(true)}>
              <FilePenLine />
              {copy
                ? t("已编辑副本 · 继续修改", "Continue editing copy")
                : t("编辑参考副本", "Edit reference copy")}
            </button>
          )}
          {copy && (
            <button className="link" onClick={resetCopy}>
              {t("放弃副本修改，恢复来源", "Discard edits and restore source")}
            </button>
          )}
          <label className="form-field">
            {t("复核依据", "Reason for decision")}
            <textarea
              className="field"
              rows={3}
              placeholder={t(
                "写明判断位置、对应问题或保留未决的原因。",
                "Explain evidence, disputed matches or why this remains open.",
              )}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        </div>
      </div>
    </Modal>
  );
}

export function SavedReference({ job, lang, t, decision, close }: Props & { decision: Decision }) {
  const { reference, reviewer, reason } = decision.expert;
  if (!reference) return null;
  return (
    <div className="ev-full review-space">
      <Editor
        lang={lang}
        src={media(job.media.id)}
        width={job.media.width}
        height={job.media.height}
        readOnly
        assist={false}
        value={{ ring: reference, previews: [], sequence: 0, past: [], future: [] }}
        space={job.space}
        onChange={() => {}}
        readOnlyToolbar={
          <>
            <button className="btn small" onClick={close}>
              <ArrowLeft />
              {t("返回复核", "Back to review")}
            </button>
            <b>
              {decision.expert.state === "final"
                ? t("专家定稿", "Expert final")
                : t("专家参考", "Expert reference")}{" "}
              · {reviewer}
            </b>
            <span className="clip" title={reason}>
              {reason}
            </span>
          </>
        }
      />
    </div>
  );
}
