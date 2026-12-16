import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { wrap } from "../geometry/index.ts";
import type { UV } from "../model.ts";
import { labels, useMeasure, type Common } from "./shared.tsx";
import { drawingSurfaces, sampleWall, type Room } from "./projections.ts";
import { reposition, type End } from "./editing.ts";
import { unfold } from "./viewport.ts";
import { dragEndpoint, lens, paint, type Lens } from "./lens.ts";

export type ViewField = (points?: UV[]) => void;
type Handle = { x: number; y: number; id: string; part: End };
export type PerspectiveControls = {
  field: ViewField;
  sameX: boolean;
  move?: (id: string, end: End, p: UV) => void;
  onDragging: (busy: boolean) => void;
  depth?: string;
  viewed?: () => void;
};
type Props = Common & PerspectiveControls;
const ends = ["top", "bottom"] as const;
function outline(room: Room, frame: Lens) {
  function path(points: UV[]) {
    let cmd = "M",
      d = "";
    for (const p of points) {
      const q = frame.screen(p);
      if (!q) {
        cmd = "M";
        continue;
      }
      d += cmd + q.x + " " + q.y;
      cmd = "L";
    }
    return d;
  }
  return (
    room.walls
      .map((w) => {
        const { top, bottom } = sampleWall(w);
        return path(top) + path(bottom);
      })
      .join("") + room.ring.pairs.map((p) => path([p.top, p.bottom])).join("")
  );
}
function bounds(frame: Lens, w: number, h: number) {
  const points: UV[] = [];
  for (let i = 0; i < 32; i++) points.push(frame.uv((w * i) / 32, 0));
  for (let i = 0; i < 32; i++) points.push(frame.uv(w, (h * i) / 32));
  for (let i = 32; i > 0; i--) points.push(frame.uv((w * i) / 32, h));
  for (let i = 32; i >= 0; i--) points.push(frame.uv(0, (h * i) / 32));
  return unfold(points);
}
function usePixels(src?: string) {
  const [pixels, set] = useState<ImageData | null>();
  useEffect(() => {
    set(undefined);
    if (!src) return;
    const img = new Image();
    img.onerror = () => set(null);
    img.onload = () => {
      try {
        const temp = document.createElement("canvas");
        temp.width = img.naturalWidth;
        temp.height = img.naturalHeight;
        const ctx = temp.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        set(ctx.getImageData(0, 0, temp.width, temp.height));
      } catch {
        set(null);
      }
    };
    img.src = src;
    return () => {
      img.onload = img.onerror = null;
    };
  }, [src]);
  return pixels;
}
function meters(data: Uint8ClampedArray, i: number) {
  const d = data[4 * i] + 256 * data[4 * i + 1];
  return d && d !== 65535 ? d / 512 : null;
}
export function Perspective({
  room,
  anchors,
  proposal,
  src,
  selection,
  lang,
  field,
  onSelect,
  move: commit,
  sameX,
  onDragging,
  depth,
  viewed,
}: Props) {
  const t = labels(lang);
  const ref = useRef<SVGSVGElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const { width: w, height: h } = useMeasure(ref);
  const [showDepth, toggle] = useState(false);
  const [opacity, setOpacity] = useState(0.5);
  const photo = usePixels(src);
  const raw = usePixels(showDepth ? depth : undefined);
  const distances =
    showDepth && raw && raw.width === photo?.width && raw.height === photo.height ? raw.data : null;
  const [error, fail] = useState(false);
  const failed = error || photo === null;
  useEffect(() => {
    if (distances && !failed) viewed?.();
  }, [distances, failed]);
  const [center, aim] = useState({ u: 0.5, v: 0.5 });
  const [fov, zoom] = useState(86);
  const [probe, point] = useState<UV>();
  const [drag, start] = useState<{
    x: number;
    y: number;
    center: UV;
    pointer: number;
    hit?: Handle;
  }>();
  const [target, setTarget] = useState<UV>();
  const hit = drag?.hit;
  const displayed =
    hit && target
      ? drawingSurfaces(reposition(room.ring, hit.id, hit.part, target, sameX), anchors?.[0])
      : room;
  useEffect(() => {
    if (!drag) return;
    const cancel = () => {
      start(undefined);
      setTarget(undefined);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancel();
      }
    };
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", cancel);
    };
  }, [drag]);
  useLayoutEffect(() => {
    if (!target) return;
    onDragging(true);
    return () => onDragging(false);
  }, [!!target, onDragging]);
  const frame = useMemo(() => lens(w, h, center.u, center.v, fov), [w, h, center, fov]);
  useEffect(() => {
    const p = room.ring.pairs.find((p) => p.id === selection?.id);
    if (p) {
      aim(p[selection?.part === "top" ? "top" : "bottom"]);
      point(undefined);
    }
  }, [selection?.id, selection?.part]);
  useLayoutEffect(() => {
    if (!photo || failed) return;
    const el = canvas.current!;
    const scale = Math.min(devicePixelRatio, (drag && !hit ? 440 : 1120) / Math.max(w, h));
    el.width = Math.max(1, Math.round(w * scale));
    el.height = Math.max(1, Math.round(h * scale));
    try {
      paint(
        el.getContext("2d")!,
        lens(el.width, el.height, center.u, center.v, fov),
        photo.data,
        photo.width,
        photo.height,
        distances ? opacity : 0,
        distances ? (i) => meters(distances, i) : undefined,
      );
      field(bounds(frame, w, h));
    } catch {
      field();
      fail(true);
    }
  }, [photo, failed, frame, field, !!drag, distances, opacity]);
  useEffect(() => () => field(), [field]);
  const handles = displayed.ring.pairs.flatMap((p) =>
    ends.flatMap((part) => {
      const q = frame.screen(p[part]);
      return q ? [{ id: p.id, part, ...q }] : [];
    }),
  );
  function down(e: PointerEvent<SVGSVGElement>) {
    if (!photo || failed || e.button !== 0 || drag || !e.isPrimary) return;
    const b = e.currentTarget.getBoundingClientRect();
    const dist = (q: Handle) => Math.hypot(q.x - e.clientX + b.left, q.y - e.clientY + b.top);
    const hit = handles.filter((q) => dist(q) < 10).sort((a, b) => dist(a) - dist(b))[0];
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    start({
      x: e.clientX,
      y: e.clientY,
      center,
      pointer: e.pointerId,
      hit: commit && !e.shiftKey ? hit : undefined,
    });
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    if (!drag || drag.pointer !== e.pointerId) return;
    if (hit) {
      if (!target && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) <= 3) return;
      setTarget(dragEndpoint(frame, hit, e.clientX - drag.x, e.clientY - drag.y));
      return;
    }
    const scale = fov / 360 / w;
    aim({
      u: wrap(drag.center.u - (e.clientX - drag.x) * scale),
      v: Math.max(0.001, Math.min(0.999, drag.center.v - (e.clientY - drag.y) * 2 * scale)),
    });
    point(undefined);
  }
  function up(e: PointerEvent<SVGSVGElement>) {
    if (!drag || drag.pointer !== e.pointerId) return;
    start(undefined);
    setTarget(undefined);
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    const b = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - b.left,
      y = e.clientY - b.top;
    if (x < 0 || x > w || y < 0 || y > h) return;
    if (Math.hypot(dx, dy) > 3) {
      if (hit) commit?.(hit.id, hit.part, dragEndpoint(frame, hit, dx, dy));
      return;
    }
    point(frame.uv(x, y));
    const picked = hit ?? handles.find((q) => Math.hypot(q.x - x, q.y - y) < 9);
    if (picked) onSelect({ id: picked.id, part: picked.part });
  }
  const marker = probe && frame.screen(probe);
  const location = probe ?? center;
  const distance =
    distances &&
    photo &&
    meters(
      distances,
      Math.min(photo.height - 1, Math.floor(location.v * photo.height)) * photo.width +
        Math.floor(location.u * photo.width),
    );
  return (
    <div className="pe-lens">
      <canvas ref={canvas} />
      <svg
        ref={ref}
        aria-label={t("局部透视", "Perspective view")}
        tabIndex={0}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onLostPointerCapture={() => {
          start(undefined);
          setTarget(undefined);
        }}
        onWheel={(e) => {
          if (!drag) zoom(Math.max(28, Math.min(115, fov + Math.sign(e.deltaY) * 5)));
        }}
      >
        {photo && !failed && (
          <g fill="none" stroke="#56c7ff" strokeWidth="1.7">
            <path d={outline(displayed, frame)} />
            {proposal && (
              <path d={outline(proposal, frame)} stroke="#ffbf45" strokeDasharray="6 4" />
            )}
            {handles.map((q) => (
              <circle
                key={q.id + q.part}
                cx={q.x}
                cy={q.y}
                r={3.5}
                fill={selection?.id === q.id ? "#ffbd43" : "#57c9ff"}
                stroke="#142646"
              />
            ))}
            {marker && <circle cx={marker.x} cy={marker.y} r="6" stroke="white" />}
          </g>
        )}
      </svg>
      {depth && (
        <div className="pe-depth">
          <label>
            <input type="checkbox" checked={showDepth} onChange={(e) => toggle(e.target.checked)} />
            {t("深度参考", "Depth")}
          </label>
          {showDepth &&
            (distances ? (
              <>
                <input
                  type="range"
                  aria-label={t("深度透明度", "Depth opacity")}
                  min="0"
                  max="1"
                  step=".05"
                  value={opacity}
                  onChange={(e) => setOpacity(e.target.valueAsNumber)}
                />
                <span>{t("近橙 · 远蓝", "Near orange · far blue")}</span>
              </>
            ) : raw === undefined ? (
              t("读取中", "Loading")
            ) : (
              t("无匹配深度", "Depth unavailable")
            ))}
        </div>
      )}
      <output>
        {failed ? t("透视不可用，请使用全景", "Use panorama · perspective unavailable") : fov + "°"}
        {probe &&
          photo &&
          " · " +
            Math.floor(probe.u * photo.width) +
            ", " +
            Math.min(photo.height - 1, Math.floor(probe.v * photo.height)) +
            " px"}
        {distances && (
          <div
            title={t(
              "Stanford 2D-3D-S · 家具也会遮挡射线",
              "Stanford 2D-3D-S · furniture may occlude walls",
            )}
          >
            {probe ? t("选点", "Point") : t("中心", "Center")}
            {t("表面距离 ", " surface ")}
            {distance ? distance.toFixed(2) + " m" : t("无效", "N/A")}
            <div>
              {t(
                "沿视线测到可见表面。门洞或遮挡处，勿凭单点定墙。",
                "Range to the visible surface. At doorways or occlusions, check more than one point.",
              )}
            </div>
          </div>
        )}
      </output>
    </div>
  );
}
