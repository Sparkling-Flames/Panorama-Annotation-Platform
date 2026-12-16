import { useRef, type MouseEvent } from "react";
import { protectedPair, type Point3 } from "../geometry/index.ts";
import type { Room, Threshold } from "./projections.ts";
import { labels, useMeasure, type Common } from "./shared.tsx";
import { planLabels, planRange } from "./viewport.ts";

export function Plan({
  room,
  proposal,
  companion,
  selection,
  onSelect,
  lang,
  axis,
  threshold,
  bearing = 0,
}: Common & { axis?: number; bearing?: number; threshold?: Threshold }) {
  const t = labels(lang);
  const ref = useRef<SVGSVGElement>(null);
  const { width: w, height: h } = useMeasure(ref);
  const visible = [
    ...room.points,
    ...(proposal?.points ?? []),
    ...(companion?.points ?? []),
  ].filter((p): p is Point3 => !!p);
  // Rotate the view about the camera before fitting its bounds. Labels stay upright.
  const cos = Math.cos(bearing),
    sin = Math.sin(bearing);
  const across = (p: Point3) => p.x * cos + p.z * sin;
  const down = (p: Point3) => p.z * cos - p.x * sin;
  const horizontal = planRange(visible.map(across));
  const vertical = planRange(visible.map(down));
  const scale = Math.max(0.0001, Math.min((w - 58) / horizontal.span, (h - 56) / vertical.span));
  const cx = w / 2 - scale * horizontal.center;
  const cy = h / 2 - scale * vertical.center;
  const x = (p: Point3) => cx + scale * across(p);
  const y = (p: Point3) => cy + scale * down(p);
  const camera = `translate(${cx} ${cy}) rotate(${(-bearing * 180) / Math.PI})`;
  const corners = room.points.map((p) => p && { x: x(p), y: y(p) });
  const labelsAt = planLabels(
    corners,
    w,
    h,
    { x: cx, y: cy },
    companion?.points.flatMap((p) => (p ? [{ x: x(p), y: y(p) }] : [])),
  );
  function pickCorner(e: MouseEvent<SVGGElement>, index: number) {
    // Short walls have overlapping hit circles. Labels always own their clicks.
    if ((e.target as Element).tagName === "circle") {
      const { left, top } = ref.current!.getBoundingClientRect();
      let nearest = Infinity;
      corners.forEach((p, i) => {
        if (!p) return;
        const distance = Math.hypot(p.x + left - e.clientX, p.y + top - e.clientY);
        if (distance < nearest) {
          nearest = distance;
          index = i;
        }
      });
    }
    const { id } = room.ring.pairs[index];
    onSelect({ id, part: selection?.id === id && selection.part === "top" ? "top" : "bottom" });
  }
  function shape(r: Room, layer: "primary" | "ghost" | "companion") {
    const active = layer === "primary";
    const edges = r.closure ? [...r.walls, r.closure] : r.walls;
    return (
      <g className={"pe-plan-" + layer}>
        {!!r.faces.length && (
          <polygon points={r.points.map((p) => x(p!) + "," + y(p!)).join(" ")} />
        )}
        {edges.map(({ a, b, id }) => {
          const path = "M" + x(a) + " " + y(a) + " L" + x(b) + " " + y(b);
          return (
            <g
              key={id}
              onClick={active ? () => onSelect({ id, part: "wall" }) : undefined}
              className={
                active && selection?.id === id && selection.part === "wall" ? "pe-picked" : ""
              }
            >
              <path
                className={id === r.closure?.id ? "pe-stroke pe-virtual" : "pe-stroke"}
                d={path}
              />
              {active && <path className="pe-hit" d={path} />}
            </g>
          );
        })}
        {r.points.map((p, i) => {
          if (!p) return null;
          const { id } = r.ring.pairs[i];
          if (r.moved && !r.moved.has(id)) return null;
          const picked = layer !== "companion" && selection?.id === id && selection.part !== "wall";
          return (
            <g
              key={id}
              className={"pe-plan-point " + (picked ? "pe-picked" : "")}
              transform={"translate(" + x(p) + " " + y(p) + ")"}
              onClick={active ? (e) => pickCorner(e, i) : undefined}
            >
              {active && labelsAt[i].leader && (
                <line className="pe-leader" x2={labelsAt[i].x} y2={labelsAt[i].y - 4} />
              )}
              {layer === "companion" ? (
                <rect
                  className="pe-end"
                  data-jamb={threshold?.matches.some(({ j }) => j === i + 1)}
                  x="-3.5"
                  y="-3.5"
                  width="7"
                  height="7"
                />
              ) : (
                <circle className="pe-end" r={active || picked ? 5 : 3} />
              )}
              {active && (
                <>
                  {protectedPair(r.ring, id) && (
                    <rect x="-7" y="-7" width="14" height="14" rx="2" className="pe-fixed" />
                  )}
                  <text x={labelsAt[i].x} y={labelsAt[i].y} textAnchor="middle">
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
          <g transform={camera + " rotate(" + (axis * 180) / Math.PI + ")"}>
            <path d="M-2000 0h4000M0 -2000v4000" className="pe-axes" />
          </g>
        )}
        {threshold?.matches.map(({ p, q, i }) => (
          <line key={i} className="pe-jamb-link" x1={x(p)} y1={y(p)} x2={x(q)} y2={y(q)} />
        ))}
        {companion && shape(companion, "companion")}
        {shape(room, "primary")}
        {proposal && shape(proposal, "ghost")}
        <g transform={camera} className="pe-camera">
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
