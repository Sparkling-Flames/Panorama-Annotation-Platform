import { useState } from "react";
import { Check, FileJson, FileSpreadsheet, Send } from "lucide-react";
import type { Project } from "../project/model.ts";
import type { Text } from "./common.tsx";
import { Modal } from "./common.tsx";
type Base = { t: Text; onClose: () => void };

export function NewProject({ t, onClose, create }: Base & { create: (name: string) => void }) {
  const [name, setName] = useState("");
  const submit = () => {
    if (name.trim()) create(name);
  };
  return (
    <Modal
      t={t}
      title={t("新建项目", "New project")}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t("取消", "Cancel")}
          </button>
          <button className="btn primary" disabled={!name.trim()} onClick={submit}>
            {t("创建并保存", "Create and save")}
          </button>
        </>
      }
    >
      <div className="stack">
        <label className="form-field">
          {t("项目名称", "Project name")}
          <input
            className="field"
            maxLength={100}
            data-autofocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) submit();
            }}
            placeholder={t("例如，室内全景试标", "e.g. Room layout pilot")}
          />
        </label>
        <p className="tip">
          {t(
            "选择新的本地 .panoproj 文件存放素材、发放清单和回件。原始照片导入后会在项目内保留副本。",
            "Choose a new local .panoproj file. It contains its own copies of the images, assignments and returned responses.",
          )}
        </p>
      </div>
    </Modal>
  );
}

export function RecordAction({
  t,
  onClose,
  kind,
  who,
  onSubmit,
}: Base & {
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

export function Exports({
  t,
  onClose,
  project,
  onSubmit,
}: Base & { project: Project; onSubmit: (format: "csv" | "json", batchId?: string) => void }) {
  const batches = Array.from(new Set(project.packages.map((m) => m.batchId)));
  const [batch, setBatch] = useState("");
  return (
    <Modal t={t} title={t("导出数据", "Export data")} onClose={onClose}>
      <div className="stack">
        <label className="form-field">
          {t("发放批次", "Batch")}
          <select className="field" value={batch} onChange={(e) => setBatch(e.target.value)}>
            <option value="">{t("全部批次", "All batches")}</option>
            {batches.map((b, i) => (
              <option key={b} value={b}>
                {t("批次", "Batch")} {i + 1} · {b.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
        <div className="export-option">
          <button className="btn" onClick={() => onSubmit("csv", batch || undefined)}>
            <FileSpreadsheet />
            {t("导出进度表", "Export progress")}
          </button>
          <p className="hint">
            {t(
              "CSV · 每项分配一行，便于核对人员、回件和冲突。",
              "CSV · One row per assignment with progress and conflicts.",
            )}
          </p>
        </div>
        <div className="export-option">
          <button className="btn primary" onClick={() => onSubmit("json", batch || undefined)}>
            <FileJson />
            {t("导出个人答卷", "Export responses")}
          </button>
          <p className="hint">
            {t(
              "JSON · 含版本、条件、角点、规整记录和用时。不会导出照片。",
              "JSON · Includes versions, conditions, corners, suggestions, and timing. No images.",
            )}
          </p>
        </div>
      </div>
    </Modal>
  );
}
