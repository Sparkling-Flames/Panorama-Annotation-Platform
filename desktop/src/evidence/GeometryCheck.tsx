import { useMemo } from "react";
import type { Comparison } from "../consensus/types.ts";
import type { Text } from "../ui/common.tsx";
import { inspectGeometry } from "./geometry.ts";
import "./geometry.css";

type Props = {
  c: Comparison;
  width: number;
  t: Text;
  pick: (ids: string[], member?: string) => void;
};

function value(n: number, places: number) {
  if (n < 1e-8) return "0";
  return Number(n.toFixed(places)) === 0 ? "<" + 10 ** -places : n.toFixed(places);
}

export function GeometryCheck({ c, width, t, pick }: Props) {
  const check = useMemo(() => inspectGeometry(c, width), [c, width]);
  if (!check) return null;
  const { corners, worst, low, high, farthest } = check;
  type Corner = (typeof corners)[number];
  const name = (p: Corner) => p.label + (p.ambiguous ? "?" : "");
  const locateGap = (p: Corner) => pick([p.id], p.offset.participantId);
  const next = (p: Corner) => corners[(corners.indexOf(p) + 1) % corners.length];
  const source = ({ offset }: Corner) =>
    offset.participantId + " · " + (offset.part === "top" ? t("上端", "top") : t("下端", "bottom"));
  const heading =
    c.source === "adjusted"
      ? t("调整稿几何", "Adjusted geometry")
      : t("共识几何", "Consensus geometry");
  return (
    <section className="ev-geo" aria-label={heading}>
      <div className="ev-line">
        <h3>{heading}</h3>
        <small>{t("相机高 = 1", "Camera height = 1")}</small>
      </div>
      {worst ? (
        <button className="ev-line" onClick={() => pick([worst.id, next(worst).id])}>
          {t("最大墙偏角", "Max deviation")}
          <span>
            {name(worst)}–{name(next(worst))}
          </span>
          <b>{value(worst.degrees!, 2)}°</b>
        </button>
      ) : (
        <div className="ev-line">
          {t("主轴不唯一，无法计算偏角", "No unique axes for wall angles")}
        </div>
      )}
      <div className="ev-line">
        {t("层高差", "Height range")}
        <span>
          <button title={t("最低角", "Lowest")} onClick={() => pick([low.id])}>
            ↓{name(low)}
          </button>
          <button title={t("最高角", "Highest")} onClick={() => pick([high.id])}>
            ↑{name(high)}
          </button>
        </span>
        <b>{value(high.height - low.height, 3)}</b>
      </div>
      <button className="ev-line" onClick={() => locateGap(farthest)}>
        {t("首稿最大点差", "Max point gap")}
        <span>{name(farthest)}</span>
        <b>{value(farthest.offset.px, 1)} px</b>
      </button>
      {farthest.offset.px > 1e-8 && <small>{source(farthest)}</small>}
      <details>
        <summary>{t("逐角明细", "Corner details")}</summary>
        <small>
          {t(
            "偏角指向下一入选角。点差取组内首稿端点到候选的最大距离。",
            "Angles refer to the next edge. Gaps compare submitted endpoints with the candidate.",
          )}
        </small>
        <div className="ev-geo-row">
          <span>{t("角组", "Group")}</span>
          <span>{t("层高", "Height")}</span>
          <span>{t("偏角", "Angle")}</span>
          <span>{t("点差 px", "Gap px")}</span>
        </div>
        {corners.map((p) => (
          <div key={p.id} className="ev-geo-row">
            <button onClick={() => pick([p.id])}>{name(p)}</button>
            <span>{p.height.toFixed(3)}</span>
            {p.degrees === undefined ? (
              <span>{p.virtual ? t("封口", "Closure") : "—"}</span>
            ) : (
              <button
                title={name(p) + "–" + name(next(p))}
                onClick={() => pick([p.id, next(p).id])}
              >
                {value(p.degrees, 2)}°
              </button>
            )}
            <button title={source(p)} onClick={() => locateGap(p)}>
              {value(p.offset.px, 1)}
            </button>
          </div>
        ))}
      </details>
    </section>
  );
}
