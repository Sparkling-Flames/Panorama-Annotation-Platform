import { useMemo, useState } from "react";
import type { Comparison } from "../consensus/types.ts";
import type { Job } from "../contracts.ts";
import { FULL } from "../editor/viewport.ts";
import type { Ring } from "../model.ts";
import { media } from "../ui/bridge.ts";
import type { Text } from "../ui/common.tsx";
import { outline, Panorama, Plan } from "./OverlayView.tsx";

export function FinalPreview({
  job,
  t,
  original,
  source,
  label,
  value,
  record,
}: {
  job: Job;
  t: Text;
  original: Comparison;
  source: Ring;
  label: string;
  value: Ring;
  record: string;
}) {
  const [view, setView] = useState(FULL);
  const [before, setBefore] = useState(false);
  const [solo, setSolo] = useState(false);
  const base = before ? source : original.ring;
  const layers = useMemo(
    () => [
      ...(base && !solo ? [{ ...outline(base), layer: "consensus" }] : []),
      { ...outline(value), layer: "person" },
    ],
    [base, value, solo],
  );
  const individual = original.inputs.find((i) => i.recordId === record);
  const extra = original.groups.filter(
    (g) => !g.selected && g.members.some((m) => m.recordId === record),
  );
  const missing = original.groups.filter(
    (g) => g.selected && !g.members.some((m) => m.recordId === record),
  );
  const labels = (groups: Comparison["groups"]) =>
    groups.map((g) => "C" + (original.groups.indexOf(g) + 1)).join("、");
  return (
    <section className="ev-final">
      <b>
        {label} · {source.pairs.length} {t("角", "corners")}
      </b>
      <div className="ev-final-views">
        <Panorama src={media(job.media.id)} t={t} view={view} setView={setView} layers={layers} />
        <Plan layers={layers} t={t} />
      </div>
      <div className="inline">
        <b>
          {t("粉色 · 待保存", "Pink · Proposed")} {value.pairs.length} {t("角", "corners")}
        </b>
        {base && (
          <label className="check">
            <input type="checkbox" checked={!solo} onChange={() => setSolo(!solo)} />
            {before
              ? t("蓝色 · 修改前", "Blue · Before")
              : t("蓝色 · 算法共识", "Blue · Consensus")}{" "}
            {base.pairs.length} {t("角", "corners")}
          </label>
        )}
      </div>
      {source !== value && (
        <button
          className="link"
          onClick={() => {
            setBefore(!before);
            setSolo(false);
          }}
        >
          {before
            ? t("与算法共识对比", "Compare with consensus")
            : t("与修改前对比", "Compare with original")}
        </button>
      )}
      {!original.ring && <p>{t("本组无有效算法轮廓。", "No valid algorithm outline.")}</p>}
      {individual && (
        <div className="tip warn">
          {t(
            "来源为个人首稿，采纳前请确认目标范围和短墙。",
            "Individual submission. Check room scope and short walls before adopting.",
          )}
          {original.groups.length > 0 && (
            <div>
              {t("原首稿含落选角组 ", "Minority groups present ")}
              {extra.length}
              {extra.length > 0 && " (" + labels(extra) + ")"}
              {t("，未匹配入选角组 ", " · Selected groups unmatched ")}
              {missing.length}
              {missing.length > 0 && " (" + labels(missing) + ")"}
            </div>
          )}
        </div>
      )}
      <small>
        {t(
          "滚轮放大，拖动查看。定稿独立保存，不替换算法共识或原始 GT。",
          "Scroll to zoom and drag to pan. Saving a final leaves the consensus and original GT intact.",
        )}
      </small>
    </section>
  );
}
