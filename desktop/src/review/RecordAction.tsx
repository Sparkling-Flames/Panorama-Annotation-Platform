import { useState } from "react";
import { Check, Send } from "lucide-react";
import { Modal, type Text } from "../ui/common.tsx";

export function RecordAction({
  t,
  onClose,
  kind,
  who,
  onSubmit,
}: {
  t: Text;
  onClose: () => void;
  kind: "resolve" | "feedback";
  who: string;
  onSubmit: (message: string) => void;
}) {
  const [message, setMessage] = useState("");
  const rework = kind === "feedback";
  return (
    <Modal
      t={t}
      title={rework ? t("退回修订", "Request a revision") : t("选用这一版", "Use this version")}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t("取消", "Cancel")}
          </button>
          <button
            className="btn primary"
            disabled={!message.trim()}
            onClick={() => onSubmit(message.trim())}
          >
            {rework ? <Send /> : <Check />}
            {rework
              ? t("生成返工包", "Create feedback package")
              : t("确认选用", "Confirm selection")}
          </button>
        </>
      }
    >
      <div className="stack">
        <b>{who}</b>
        <div className="tip">
          {rework
            ? t(
                "只向本人发放所选原稿和下面的说明，保留原有辅助条件。返工会单独登记。",
                "The new package contains this person's selected version and your note. It retains the original fit policy and is counted separately.",
              )
            : t(
                "原件和选择依据都将保留。来源仍不明确的修订会继续待查。",
                "The originals and your decision are preserved. Ambiguous revisions remain flagged.",
              )}
        </div>
        <label className="form-field">
          {rework ? t("返工说明", "Feedback") : t("选用理由", "Reason")}
          <textarea
            rows={4}
            className="field"
            data-autofocus
            maxLength={4000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>
      </div>
    </Modal>
  );
}
