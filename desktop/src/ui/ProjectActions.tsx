import { useState } from "react";
import { FileJson, FileSpreadsheet } from "lucide-react";
import type { Project } from "../project/model.ts";
import { Modal, type Text } from "./common.tsx";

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
