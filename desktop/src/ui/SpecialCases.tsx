import { useState } from "react";
import { DoorOpen, CircleSlash } from "lucide-react";
import { OOS_REASONS, type Draft, type Space, type SpecialReport } from "../contracts.ts";
import { pending } from "../core/history.ts";
import { Modal, type Text } from "./common.tsx";
import { reasonLabel } from "./report.ts";

type Props = {
  t: Text;
  draft: Draft;
  kind?: Space["kind"];
  disabled: boolean;
  report: (value: SpecialReport, note: string) => void;
};

export function SpecialCases(props: Props) {
  const { t, kind, draft, disabled } = props;
  const [mode, open] = useState<SpecialReport["kind"]>();
  if (kind) return null;
  const preview = pending(draft.drawing);
  const hint = preview ? t("请先采用或放弃规整建议", "Apply or discard the fit first") : undefined;
  return (
    <div className="actions" role="group" aria-label={t("特殊情况", "Special cases")}>
      <button
        className="btn small"
        disabled={disabled || !!preview}
        title={hint ?? t("报告布局不适用", "Report out of scope")}
        onClick={() => open("oos")}
      >
        <CircleSlash /> OOS
      </button>
      <button
        className="btn small"
        disabled={disabled || !!preview}
        title={hint ?? t("报告相机位于门洞交界", "Report doorway viewpoint")}
        onClick={() => open("doorway")}
      >
        <DoorOpen /> {t("门洞", "Doorway")}
      </button>
      {mode && <ReportDialog {...props} mode={mode} close={() => open(undefined)} />}
    </div>
  );
}

function ReportDialog({
  t,
  draft,
  mode,
  close,
  report,
}: Props & {
  mode: SpecialReport["kind"];
  close: () => void;
}) {
  const [reason, select] = useState<(typeof OOS_REASONS)[number]>();
  const [note, write] = useState(draft.note);
  const oos = mode === "oos";
  const required = reason === "other";
  const count = draft.drawing.ring.pairs.length;
  return (
    <Modal
      t={t}
      onClose={close}
      title={
        oos ? t("OOS · 布局不适用", "Out of scope") : t("标记门洞交界", "Report doorway viewpoint")
      }
      footer={
        <>
          <button className="btn" onClick={close}>
            {t("取消", "Cancel")}
          </button>
          <button
            className="btn primary"
            disabled={oos && (!reason || (required && !note.trim()))}
            onClick={() =>
              report(oos ? { kind: "oos", reason: reason! } : { kind: "doorway" }, note)
            }
          >
            {oos ? t("确认 OOS 定稿", "Finalize as OOS") : t("确认门洞定稿", "Finalize as doorway")}
          </button>
        </>
      }
    >
      <div className="stack sheet-form">
        <p>
          {oos
            ? t(
                "无法确定合理的单层闭合布局时使用。局部遮挡、转角多或存在多种画法时，请先尝试绘制。",
                "Use when no valid single-level layout can be outlined. Occlusion or multiple possible outlines alone do not qualify.",
              )
            : t(
                "相机位于两个房间的交界，难以确定该画哪一侧。请勿合并两室。负责人可据此另发双室任务。",
                "The camera is between rooms. Do not merge them. The organizer can assign the two rooms separately.",
              )}
        </p>
        {oos && (
          <fieldset className="report-reasons">
            <legend>{t("主要原因（必选）", "Main reason (required)")}</legend>
            {OOS_REASONS.map((key) => (
              <label className="check" key={key}>
                <input
                  type="radio"
                  name="oos"
                  checked={reason === key}
                  onChange={() => select(key)}
                />
                {reasonLabel(key, t)}
              </label>
            ))}
          </fieldset>
        )}
        <label className="form-field">
          {required
            ? t("说明原因（必填）", "Reason (required)")
            : t("补充说明（可选）", "Note (optional)")}
          <textarea
            className="field"
            rows={2}
            maxLength={4000}
            value={note}
            onChange={(e) => write(e.target.value)}
          />
        </label>
        <div className="tip">
          {count > 0 && t("保留已画的 " + count + " 个墙角。", "Keeps " + count + " corners. ")}
          {t(
            "本次报告将作为定稿保存，不计入布局共识。改动需新建修订。",
            "This final report is excluded from layout consensus. Changes require a new revision.",
          )}
        </div>
      </div>
    </Modal>
  );
}
