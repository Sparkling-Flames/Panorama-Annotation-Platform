import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import type { Ring, UV } from "../model.ts";
import { sampleWall, surfaces } from "../editor/projections.ts";
import { useMeasure } from "../editor/shared.tsx";
import {
  FULL,
  layout,
  planRange,
  pan,
  unfold,
  zoom,
  type Frame,
  type View,
} from "../editor/viewport.ts";
import type { Text } from "../ui/common.tsx";
import "./evidenceMap.css";
type Controls = { view: View; setView: (v: View) => void; t: Text };
export function ZoomControls({ view, setView, t }: Controls) {
  const fit = (factor: number) => setView(zoom({ width: 2, height: 1 }, view, factor));
  return (
    <>
      <button
        type="button"
        aria-label={t("缩小全景", "Zoom out")}
        disabled={view.zoom <= 1}
        onClick={() => fit(0.8)}
      >
        <Minus />
      </button>
      <span>{Math.round(view.zoom * 100)}%</span>
      <button
        type="button"
        aria-label={t("放大全景", "Zoom in")}
        disabled={view.zoom >= 24}
        onClick={() => fit(1.25)}
      >
        <Plus />
      </button>
      <button
        type="button"
        aria-label={t("恢复全景", "Reset panorama")}
        onClick={() => setView(FULL)}
      >
        <RotateCcw />
      </button>
    </>
  );
}
export function outline(ring: Ring) {
  const room = surfaces(ring);
  const path = (points: UV[]) => "M" + points.map((p) => p.u + " " + p.v).join("L");
  const walls = room.walls.map((w) => {
    const { top, bottom } = sampleWall(w);
    return { id: w.id, d: path(top) + path(bottom) };
  });
  const columns = ring.pairs.map((p) => path(unfold([p.top, p.bottom]))).join("");
  return { room, walls, columns };
}
export type Outline = ReturnType<typeof outline> & { active?: string; layer?: string };
export function Plan({ layers, t }: { layers: Pick<Outline, "room" | "layer">[]; t: Text }) {
  const points = layers.flatMap((l) => l.room.points).filter((p) => p !== null);
  const { min: x, span: w } = planRange(points.map((p) => p.x));
  const { min: z, span: h } = planRange(points.map((p) => p.z));
  const pad = Math.max(w, h) * 0.1;
  return (
    <svg
      className="ic-plan"
      aria-label={t("俯视对照", "Plan comparison")}
      viewBox={[x - pad, z - pad, w + 2 * pad, h + 2 * pad].join(" ")}
    >
      {layers.map(({ layer, room }) => (
        <g key={layer} data-layer={layer}>
          {room.walls.map(({ a, b, id }) => (
            <line key={id} x1={a.x} y1={a.z} x2={b.x} y2={b.z} />
          ))}
          {room.closure && (
            <line
              strokeDasharray="2 4"
              x1={room.closure.a.x}
              y1={room.closure.a.z}
              x2={room.closure.b.x}
              y2={room.closure.b.z}
            />
          )}
        </g>
      ))}
      <circle r={pad * 0.22} fill="white" />
    </svg>
  );
}

export function Photo({
  src,
  frame,
  primary,
  layers,
  children,
}: {
  src: string;
  frame: Frame;
  primary?: Outline;
  layers: Outline[];
  children?: ReactNode;
}) {
  const { x, y, w, h, left, right } = frame;
  const clip = useId(),
    lines = useId();
  return (
    <>
      <defs>
        <clipPath id={clip}>
          <rect x={left} y={y} width={right - left} height={h} />
        </clipPath>
      </defs>
      <g clipPath={"url(#" + clip + ")"}>
        {[0, -1, 1].map((i) => (
          <image
            key={i}
            href={src}
            x={x + i * w}
            y={y}
            width={w}
            height={h}
            preserveAspectRatio="none"
          />
        ))}
        <g transform={`translate(${x} ${y}) scale(${w} ${h})`}>
          <g className="em-lines" id={lines} fill="none">
            {layers.map((layer, i) => (
              <path
                key={i}
                className="em-sample"
                data-layer={layer.layer}
                d={layer.columns + layer.walls.map((w) => w.d).join("")}
              />
            ))}
            {primary?.walls.map((w) => (
              <path data-wall={w.id} data-active={primary.active === w.id} key={w.id} d={w.d} />
            ))}
          </g>
          <use href={"#" + lines} x="-1" />
          <use href={"#" + lines} x="1" />
        </g>
        {children}
      </g>
    </>
  );
}

export function Panorama({
  children,
  primary,
  layers,
  src,
  view,
  setView,
  t,
}: {
  children?: (frame: Frame) => ReactNode;
  primary?: Outline;
  layers: Outline[];
  src: string;
} & Controls) {
  const ref = useRef<SVGSVGElement>(null);
  const size = useMeasure(ref);
  const frame = layout(size, view);
  const drag = useRef<{ x: number; y: number; view: View; id: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const svg = ref.current!;
    function wheel(e: WheelEvent) {
      e.preventDefault();
      const bounds = svg.getBoundingClientRect();
      if (!drag.current)
        setView(
          zoom(
            size,
            view,
            Math.exp(-Math.sign(e.deltaY) * 0.18),
            e.clientX - bounds.left,
            e.clientY - bounds.top,
          ),
        );
    }
    svg.addEventListener("wheel", wheel, { passive: false });
    return () => svg.removeEventListener("wheel", wheel);
  }, [size, view, setView]);
  return (
    <div className="em-pano">
      <svg
        ref={ref}
        aria-label={t("复核全景", "Review panorama")}
        onError={() => setFailed(true)}
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as Element).closest('[role="button"]')) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, view, id: e.pointerId };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d && e.pointerId === d.id)
            setView(pan(size, d.view, e.clientX - d.x, e.clientY - d.y));
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <Photo src={src} frame={frame} primary={primary} layers={layers}>
          {children?.(frame)}
        </Photo>
      </svg>
      {failed && (
        <span role="alert">
          {t(
            "全景加载失败，可继续查看俯视图。",
            "The panorama could not load. The plan is still available.",
          )}
        </span>
      )}
    </div>
  );
}
