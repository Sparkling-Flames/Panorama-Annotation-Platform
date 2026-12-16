import { useMemo, useState } from "react";
import type { Comparison } from "../consensus/types.ts";
import { expertGaps } from "./geometry.ts";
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
  comparison,
  restored,
  source,
  label,
  value,
  record,
}: {
  job: Job;
  t: Text;
  original: Comparison;
  comparison: Comparison;
  restored?: Comparison["inputs"][number];
  source: Ring;
  label: string;
  value: Ring;
  record: string;
}) {
  const [view, setView] = useState(FULL);
  const [before, setBefore] = useState(false);
  const [solo, setSolo] = useState(false);
  const [showMember, toggleMember] = useState(false);
  const base = showMember && restored ? restored.ring : before ? source : original.ring;
  const layers = useMemo(
    () => [
      ...(base && !solo ? [{ ...outline(base), layer: "consensus" }] : []),
      { ...outline(value), layer: "person" },
    ],
    [base, value, solo],
  );
  const individual = original.inputs.some((i) => i.recordId === record);
  const gaps = useMemo(
    () => (individual ? undefined : expertGaps(original, comparison, value, job.media.width)),
    [individual, original, comparison, value, job.media.width],
  );
  const describe = (g: NonNullable<typeof gaps>["submitted"]) =>
    g
      ? [
          g.px.toFixed(1) + " px",
          t("角 ", "Corner ") + g.corner,
          g.part === "top" ? t("上端", "top") : t("下端", "bottom"),
          g.person,
        ]
          .filter(Boolean)
          .join(" · ")
      : "—";
  const extra: string[] = [];
  const missing: string[] = [];
  if (individual) {
    for (const [i, group] of comparison.groups.entries()) {
      const matched = group.members.some((m) => m.recordId === record);
      if (matched && !group.selected) extra.push("C" + (i + 1));
      if (!matched && group.selected) missing.push("C" + (i + 1));
    }
  }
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
            {showMember && restored
              ? t("蓝色 · 首稿 ", "Blue · Submission ") + restored.participantId
              : before
                ? t("蓝色 · 修改前", "Blue · Before")
                : t("蓝色 · 原始算法共识", "Blue · Original consensus")}{" "}
            {base.pairs.length} {t("角", "corners")}
          </label>
        )}
      </div>
      {restored && (
        <button
          className="link"
          onClick={() => {
            toggleMember(!showMember);
            setSolo(false);
          }}
        >
          {showMember
            ? t("返回轮廓对比", "Back to comparison")
            : t("对照落选角原稿 · ", "Compare restored source · ") + restored.participantId}
        </button>
      )}
      {source !== value && !showMember && (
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
      {gaps && (
        <div className="tip">
          {t("距原共识最大位移", "Max shift from consensus")}　{describe(gaps.consensus)}
          <br />
          {t("距首稿最大点差", "Max gap to submissions")}　{describe(gaps.submitted)}
          {gaps.matched < value.pairs.length && (
            <div>
              {t("首稿仅比较明确对应的角", "Unambiguous matches only")} · {gaps.matched}/
              {value.pairs.length}
            </div>
          )}
        </div>
      )}
      {individual && (
        <div className="tip warn">
          {t(
            "来源为个人首稿，采纳前请确认目标范围和短墙。",
            "Individual submission. Check room scope and short walls before adopting.",
          )}
          {comparison.groups.length > 0 && (
            <div>
              {comparison.source === "adjusted"
                ? t("调整后分组", "Adjusted groups")
                : t("原始分组", "Original groups")} ·{" "}
              {t("原首稿含落选角组 ", "Minority groups present ")}
              {extra.length}
              {extra.length > 0 && " (" + extra.join("、") + ")"}
              {t("，未匹配入选角组 ", " · Selected groups unmatched ")}
              {missing.length}
              {missing.length > 0 && " (" + missing.join("、") + ")"}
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
