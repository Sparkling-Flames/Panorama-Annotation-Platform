import { useState } from "react";
import { ArrowLeft, FilePenLine } from "lucide-react";
import type { Comparison } from "../consensus/types.ts";
import type { Job } from "../contracts.ts";
import { Editor } from "../editor/Editor.tsx";
import type { Lang, Ring } from "../model.ts";
import type { Decision, ReviewPlan } from "../project/decisions.ts";
import { media } from "../ui/bridge.ts";
import { Modal, type Text } from "../ui/common.tsx";
import { ReferenceEditor } from "./ReferenceEditor.tsx";

type Props = { job: Job; lang: Lang; t: Text; close: () => void };

export function DecisionSheet({
  job,
  t,
  lang,
  close,
  original,
  adjusted,
  inspected,
  submit,
}: Props & {
  original: Comparison;
  adjusted?: Comparison;
  inspected: [string, string][];
  submit: (v: ReviewPlan) => void;
}) {
  const [reviewer, setReviewer] = useState("");
  const [reason, setReason] = useState("");
  const [basis, choose] = useState("");
  const [copy, update] = useState<Ring>();
  const [editing, edit] = useState(false);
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
  const reference = copy ?? options.find((o) => o.id === basis)?.ring;
  if (editing && reference)
    return (
      <div className="ev-full review-space">
        <ReferenceEditor
          job={job}
          value={reference}
          lang={lang}
          onCancel={() => edit(false)}
          onChange={(ring) => {
            update(ring);
            edit(false);
          }}
        />
      </div>
    );
  return (
    <Modal
      t={t}
      title={t("记录裁决", "Record decision")}
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={close}>
            {t("取消", "Cancel")}
          </button>
          <button
            className="btn primary"
            disabled={!reviewer.trim() || !reason.trim()}
            onClick={() =>
              submit({
                taskId: job.taskId,
                filter: original.filter,
                reviewer: reviewer.trim(),
                reason: reason.trim(),
                adjustments: adjusted?.adjustments ?? [],
                inspected,
                ...(basis && { basis, reference }),
              })
            }
          >
            {t("保存复核版本", "Save review")}
          </button>
        </>
      }
    >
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
            onChange={(e) => {
              choose(e.target.value);
              update(undefined);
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
        {basis && (
          <button className="btn" onClick={() => edit(true)}>
            <FilePenLine />
            {copy
              ? t("已编辑副本 · 继续修改", "Continue editing copy")
              : t("编辑参考副本", "Edit reference copy")}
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
              {t("专家参考", "Expert reference")} · {reviewer}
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
