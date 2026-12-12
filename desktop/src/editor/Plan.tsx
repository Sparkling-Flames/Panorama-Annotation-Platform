import { useRef } from "react";
import type { Point3 } from "../geometry/index.ts";
import type { Room } from "./projections.ts";
import { labels, useMeasure, type Common } from "./shared.tsx";

export function Plan({
  room,
  proposal,
  selection,
  onSelect,
  lang,
  axis,
}: Common & { axis?: number }) {
  const t = labels(lang);
  const ref = useRef<SVGSVGElement>(null);
  const { width: w, height: h } = useMeasure(ref);
  const visible = [...room.points, ...(proposal?.points ?? [])].filter((p): p is Point3 => !!p);
  const xs = [0, ...visible.map((p) => p.x)],
    zs = [0, ...visible.map((p) => p.z)];
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...zs),
    bottom = Math.max(...zs);
  const scale = Math.max(
    0.0001,
    Math.min((w - 58) / (right - left || 1), (h - 56) / (bottom - top || 1)),
  );
  const x = (a: number) => w / 2 + scale * (a - (left + right) / 2);
  const y = (b: number) => h / 2 + scale * (b - (top + bottom) / 2);
  function shape(r: Room, ghost = false) {
    return (
      <g className={ghost ? "pe-plan-ghost" : "pe-plan-primary"}>
        {!!r.faces.length && (
          <polygon points={r.points.map((p) => x(p!.x) + "," + y(p!.z)).join(" ")} />
        )}
        {r.walls.map(({ a, b, id }) => {
          const path = "M" + x(a.x) + " " + y(a.z) + " L" + x(b.x) + " " + y(b.z);
          return (
            <g
              key={id}
              onClick={() => onSelect({ id, part: "wall" })}
              className={selection?.id === id && selection.part === "wall" ? "pe-picked" : ""}
            >
              <path className="pe-stroke" d={path} />
              {!ghost && <path className="pe-hit" d={path} />}
            </g>
          );
        })}
        {r.points.map((p, i) => {
          if (!p) return null;
          const { id, locked } = r.ring.pairs[i];
          const picked = selection?.id === id && selection.part !== "wall";
          return (
            <g
              key={id}
              className={"pe-plan-point " + (picked ? "pe-picked" : "")}
              transform={"translate(" + x(p.x) + " " + y(p.z) + ")"}
              onClick={() =>
                onSelect({ id, part: picked && selection?.part === "top" ? "top" : "bottom" })
              }
            >
              <circle className="pe-end" r={ghost ? 3 : 5} />
              {!ghost && (
                <>
                  {locked && (
                    <rect x="-7" y="-7" width="14" height="14" rx="2" className="pe-fixed" />
                  )}
                  <text
                    x={x(p.x) < w / 2 ? -10 : 10}
                    y={y(p.z) < h / 2 ? -5 : 12}
                    textAnchor="middle"
                  >
                    {i + 1}
                  </text>
                  <circle r="11" fill="transparent" />
                </>
              )}
            </g>
          );
        })}
      </g>
    );
  }
  return (
    <div className="pe-plan">
      <svg ref={ref} aria-label={t("俯视轮廓", "Floor plan")} data-testid="plan">
        {axis !== undefined && (
          <g
            transform={
              "translate(" + x(0) + " " + y(0) + ") rotate(" + (axis * 180) / Math.PI + ")"
            }
          >
            <path d="M-2000 0h4000M0 -2000v4000" className="pe-axes" />
          </g>
        )}
        {shape(room)}
        {proposal && shape(proposal, true)}
        <g transform={"translate(" + x(0) + " " + y(0) + ")"} className="pe-camera">
          <path d="M0 0L-9 -15Q0 -20 9 -15Z" />
          <circle r="4" />
        </g>
      </svg>
      {!visible.length && (
        <span className="pe-empty">
          {room.points.length
            ? t("无法推算地面位置", "Check floor points")
            : t("完成第一对点后显示轮廓", "Place a pair to start the plan")}
        </span>
      )}
    </div>
  );
}
