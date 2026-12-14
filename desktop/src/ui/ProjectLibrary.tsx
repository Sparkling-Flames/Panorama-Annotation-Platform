import { useState } from "react";
import {
  Check,
  CheckCheck,
  ImagePlus,
  Maximize2,
  Plus,
  Search,
  Send,
  Users,
  Layers,
  FileInput,
} from "lucide-react";
import { ImageCompare } from "../evidence/ImageCompare.tsx";
import type { Project } from "../project/model.ts";
import type { Lang } from "../model.ts";
import { MiB, type Asset } from "../contracts.ts";
import { media, thumbnail } from "./bridge.ts";
import { Modal, type Text } from "./common.tsx";
import type { Row } from "../project/index.ts";

type Props = Pick<Project, "groundTruth" | "reviews"> & {
  lang: Lang;
  study: (taskId: string) => void;
  inspect: (row: Row, recordId: string) => void;
  addGT: () => void;
  t: Text;
  assets: Asset[];
  rows: Row[];
  selected: string[];
  change: (ids: string[]) => void;
  add: () => void;
  addRGBD?: () => void;
  issue: () => void;
};
export function ProjectLibrary({
  t,
  assets,
  selected,
  change,
  add,
  addRGBD,
  issue,
  rows,
  lang,
  groundTruth,
  reviews,
  study,
  inspect,
  addGT,
}: Props) {
  const [index, compare] = useState<number>();
  const [image, setImage] = useState<Asset>();
  const [q, setQuery] = useState("");
  const visible = assets.filter((a) =>
    (a.name + " " + a.id).toLowerCase().includes(q.toLowerCase()),
  );
  const picked = new Set(selected);
  const selectedHere = visible.filter((a) => picked.has(a.id)).length;
  const hidden = selected.length - selectedHere;
  const all = visible.length > 0 && selectedHere === visible.length;
  function toggle(id: string) {
    change(picked.has(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  }
  function toggleAll() {
    for (const a of visible) all ? picked.delete(a.id) : picked.add(a.id);
    change([...picked]);
  }
  if (!assets.length)
    return (
      <section className="empty-workspace">
        <svg className="empty-panorama" viewBox="0 0 264 130" fill="none" aria-hidden>
          <path d="M12 5h240v120H12z" fill="var(--light)" stroke="var(--border)" />
          <path d="M12 65h240M132 5v120" stroke="#afbad3" strokeDasharray="3 4" />
          <path
            d="M12 29q16 1 30 10Q72 8 102 39q30-31 60 0 30-31 60 0 14-9 30-10v72q-16-1-30-10-30 31-60 0-30 31-60 0-30 31-60 0-14 9-30 10z"
            fill="#2855d916"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          {[42, 102, 162, 222].map((x) => (
            <g key={x} stroke="currentColor" strokeWidth="1.5" fill="white">
              <path d={`M${x} 39v52`} />
              <circle cx={x} cy="39" r="3" />
              <circle cx={x} cy="91" r="3" />
            </g>
          ))}
        </svg>
        <h2>{t("导入第一张全景图", "Add your first panorama")}</h2>
        <p>
          {t(
            "请选择已经调平的全幅 2:1 全景图。支持 JPEG 或 PNG，可多选。",
            "Choose one or more level 2:1 equirectangular JPEG or PNG images.",
          )}
        </p>
        {addRGBD && (
          <button className="btn" onClick={addRGBD}>
            {t("导入 Stanford RGB-D", "Import Stanford RGB-D")}
          </button>
        )}
        <button className="btn primary large" onClick={add}>
          <Plus />
          {t("导入全景", "Import panoramas")}
        </button>
        <span className="hint">
          {t(
            "每张最多 8192 × 4096，64 MiB。项目保存独立副本。",
            "Up to 8192 × 4096 and 64 MiB per file. A copy stays in your project.",
          )}
        </span>
      </section>
    );
  const counts = new Map<string, { assigned: Set<string>; received: Set<string> }>();
  for (const r of rows) {
    if (r.task.source || r.status === "disabled") continue;
    const key = r.task.media.id;
    const info = counts.get(key) ?? { assigned: new Set(), received: new Set() };
    info.assigned.add(r.manifest.participantId);
    if (r.status === "received") info.received.add(r.manifest.participantId);
    counts.set(key, info);
  }
  return (
    <>
      <div className="filter-bar">
        <label className="asset-search">
          <Search size={16} />
          <input
            className="field search"
            type="search"
            aria-label={t("搜索全景", "Search images")}
            value={q}
            placeholder={t("搜索文件名或素材编号", "Search name or ID")}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button className="btn" onClick={toggleAll} disabled={!visible.length}>
          <CheckCheck />
          {all ? t("取消当前全选", "Deselect visible") : t("全选当前", "Select visible")}
        </button>
        <span className="selection-count">
          {selected.length
            ? t(
                "已选 " + selected.length + " / " + assets.length,
                "Selected " + selected.length + " / " + assets.length,
              )
            : t(
                "未勾选，将分配全部 " + assets.length + " 张",
                "No selection · assign all " + assets.length,
              )}
          {hidden > 0 && (
            <strong>{t(" · 筛选外 " + hidden + " 张", " · " + hidden + " outside filter")}</strong>
          )}
        </span>
        <div className="actions">
          <button
            className="btn"
            onClick={addGT}
            title={t(
              "按完整文件名和图片尺寸匹配 JSON，仅项目端可见",
              "Match JSON by filename and dimensions. Project only.",
            )}
          >
            <FileInput />
            {t("导入原始 GT", "Import GT")}
          </button>
          {addRGBD && (
            <button
              className="btn"
              onClick={addRGBD}
              title={t(
                "选择 Stanford 2D-3D-S 的全景 RGB 和同级 depth 目录",
                "Select Stanford panorama RGB with sibling depth folder",
              )}
            >
              + RGB-D
            </button>
          )}
          <button className="btn" onClick={add}>
            <ImagePlus />
            {t("导入全景", "Import panoramas")}
          </button>
          <button className="btn primary" onClick={issue}>
            <Send />
            {t("分配任务", "Assign tasks")}
          </button>
        </div>
      </div>
      <div className="asset-grid">
        {visible.map((a, i) => {
          const chosen = picked.has(a.id),
            index = selected.indexOf(a.id);
          const count = counts.get(a.id);
          return (
            <article className={"pano-card" + (chosen ? " chosen" : "")} key={a.id}>
              <div className="asset-picture">
                <button
                  className="preview-media"
                  onClick={() => setImage(a)}
                  aria-label={t("查看大图", "Enlarge") + " " + a.name}
                >
                  <img alt="" loading="lazy" src={thumbnail(a.id)} />
                  <Maximize2 />
                </button>
                <button
                  className="asset-check"
                  aria-pressed={chosen}
                  onClick={() => toggle(a.id)}
                  aria-label={t("选择", "Select") + " " + a.name}
                >
                  {chosen && (
                    <>
                      <Check />
                      {index + 1}
                    </>
                  )}
                </button>
              </div>
              <button
                className="asset-caption"
                onClick={() => toggle(a.id)}
                aria-pressed={chosen}
                title={a.name + " · " + a.id}
              >
                <b className="clip">{a.name}</b>
                <span className="asset-meta">
                  <span>
                    {a.depth && "RGB-D · "}
                    {a.width} × {a.height}
                  </span>
                  <span>{(a.bytes / MiB).toFixed(1)} MiB</span>
                  <code>{a.id.slice(0, 6)}</code>
                </span>
              </button>
              <button
                className="asset-footer"
                aria-label={t("按图对照 ", "Compare ") + a.name}
                onClick={() => compare(i)}
              >
                <Users size={15} />
                <span>
                  {count
                    ? t("已收 ", "Returned ") + count.received.size + " / " + count.assigned.size
                    : t("待分配", "Unassigned")}
                </span>
                {groundTruth?.[a.id] && <small>GT</small>}
                <b>
                  <Layers size={15} />
                  {t("按图对照", "Compare")}
                </b>
              </button>
            </article>
          );
        })}
        {!visible.length && <p>{t("没有匹配的全景图。", "No matching images.")}</p>}
      </div>
      {index !== undefined && (
        <ImageCompare
          key={visible[index].id}
          asset={visible[index]}
          rows={rows}
          gt={groundTruth?.[visible[index].id]}
          reviews={reviews}
          t={t}
          lang={lang}
          index={index}
          count={visible.length}
          navigate={compare}
          study={study}
          inspect={inspect}
        />
      )}
      {image && (
        <Modal wide title={image.name} t={t} onClose={() => setImage(undefined)}>
          <img alt={image.name} src={media(image.id)} className="asset-full" />
          <div className="hint">
            {image.width} × {image.height} · {image.id}
          </div>
        </Modal>
      )}
    </>
  );
}
