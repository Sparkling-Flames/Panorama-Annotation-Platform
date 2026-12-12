import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { UV } from "../model.ts";
import { reposition, type End, type Selection } from "./editing.ts";
import { sampleWall, surfaces, type Room } from "./projections.ts";
import { labels, useMeasure, type Common } from "./shared.tsx";
import {
  cornerLabels,
  focus,
  layout,
  pan,
  toScreen,
  toWorld,
  unfold,
  zoom,
  type Frame,
  type View,
} from "./viewport.ts";

type LayerProps = { room: Room; w: number; h: number; selected: Selection | null; ghost?: boolean };
const pixels = (value: number) => Math.round(value * 100) / 100;
const Layer = memo(function Layer({ room, w, h, selected, ghost }: LayerProps) {
  const points = (path: UV[]) => path.map((p) => pixels(p.u * w) + "," + pixels(p.v * h)).join(" ");
  const tags = useMemo(
    () => (ghost ? [] : cornerLabels(room.ring.pairs, w, h)),
    [ghost, room.ring, w, h],
  );
  const walls = useMemo(
    () => room.walls.map((wall) => ({ id: wall.id, ...sampleWall(wall) })),
    [room],
  );
  return (
    <g className={ghost ? "pe-overlay" : "pe-drawing"}>
      {walls.map((wall) => (
        <g
          key={wall.id}
          data-pair={wall.id}
          data-part="wall"
          className={selected?.id === wall.id && selected.part === "wall" ? "pe-picked" : ""}
        >
          {[wall.top, wall.bottom].map((path, j) => (
            <g key={j}>
              {!ghost && <polyline className="pe-hit" points={points(path)} />}
              <polyline className="pe-stroke" points={points(path)} />
            </g>
          ))}
        </g>
      ))}
      {room.ring.pairs.map((p, i) => {
        if (room.moved && !room.moved.has(p.id)) return null;
        const tag = tags[i];
        const picked = selected?.id === p.id && selected.part !== "wall";
        const column = unfold([p.top, p.bottom]);
        const du = column[1].u - column[0].u;
        const halfTurn = Math.abs(Math.abs(du) - 0.5) < 1e-9;
        const dx = (du * w) / 2;
        return (
          <g
            key={p.id}
            className={(picked ? "pe-picked " : "") + (room.points[i] ? "" : "pe-invalid")}
          >
            {!halfTurn && <polyline className="pe-stroke pe-vertical" points={points(column)} />}
            {!ghost && room.points[i] && Math.abs(dx) > 3 && (
              <path
                className="pe-offset"
                d={
                  "M" +
                  column[0].u * w +
                  " " +
                  p.top.v * h +
                  "h" +
                  dx +
                  "M" +
                  column[1].u * w +
                  " " +
                  p.bottom.v * h +
                  "h" +
                  -dx
                }
              />
            )}
            {(["top", "bottom"] as const).map((part) => (
              <g
                key={part}
                data-pair={p.id}
                data-part={part}
                transform={"translate(" + pixels(p[part].u * w) + " " + pixels(p[part].v * h) + ")"}
              >
                {part === "top" && tag && tag.x !== 0 && (
                  <line x2={tag.x} y2={tag.y} className="pe-leader" />
                )}
                {picked && selected?.part === part && !ghost && (
                  <circle r="10" className="pe-target" />
                )}
                <circle r={ghost ? 4 : 5} className="pe-end" />
                {!ghost && (
                  <>
                    <circle r="11" fill="transparent" />
                    {part === "top" && (
                      <g transform={`translate(${tag.x} ${tag.y})`} className="pe-index">
                        <rect x="-11" y="-9" width="22" height="18" rx="5" />
                        <text y="4" textAnchor="middle">
                          {i + 1}
                        </text>
                      </g>
                    )}
                    {p.locked && (
                      <path
                        d="M7 -4 v-3 a3 3 0 0 1 6 0 v3 M6 -4 h8 v7 h-8z"
                        className="pe-padlock"
                      />
                    )}
                  </>
                )}
              </g>
            ))}
          </g>
        );
      })}
    </g>
  );
});

type ImageProps = Pick<Common, "room" | "proposal" | "selection" | "src" | "anchors"> & {
  frame: Frame;
  onLoad: () => void;
  onError: () => void;
};
function usePhoto(src: string, lang: Common["lang"]) {
  const t = labels(lang);
  const [loaded, setLoaded] = useState<{ src: string; ok: boolean }>();
  const loading = loaded?.src !== src;
  const ready = !loading && loaded?.ok === true;
  return {
    ready,
    loading,
    onLoad: () => setLoaded({ src, ok: true }),
    onError: () => setLoaded({ src, ok: false }),
    message: ready ? null : (
      <p
        role={loading ? "status" : "alert"}
        className={"pe-error" + (loading ? " pe-loading" : "")}
      >
        {loading
          ? t("正在加载全景…", "Loading panorama…")
          : t("全景加载失败，请重新打开任务。", "Unable to load the panorama. Reopen the task.")}
      </p>
    ),
  };
}
const PanoramaImage = memo(function PanoramaImage({
  room,
  anchors,
  proposal,
  selection,
  src,
  frame,
  onLoad,
  onError,
}: ImageProps) {
  const clip = useId();
  const { x, y, w, h, left, right } = frame;
  return (
    <>
      <defs>
        <clipPath id={clip}>
          <rect x={left} y={y} width={right - left} height={h} />
        </clipPath>
      </defs>
      <g clipPath={"url(#" + clip + ")"}>
        {[0, -1, 1].map((i) => (
          <g key={i} transform={"translate(" + (x + i * w) + " " + y + ")"}>
            <image
              key={src}
              width={w}
              height={h}
              href={src}
              onLoad={i === 0 ? onLoad : undefined}
              onError={i === 0 ? onError : undefined}
              preserveAspectRatio="none"
              className="pe-image"
            />
          </g>
        ))}
        {anchors?.map(({ key, label, anchor }, j) => {
          const point = toScreen(frame, anchor);
          if (point.x < left || point.x > right) return null;
          // Move only the label at an image boundary. The anchor itself stays on its ray.
          const radius = Math.max(13, key.length * 4 + 5);
          const dx = Math.min(right - radius - 2, Math.max(left + radius + 2, point.x)) - point.x;
          const dy = point.y < Math.max(y, 0) + 35 ? 22 : -22;
          return (
            <g
              key={key}
              data-space={key}
              className={j ? "pe-anchor pe-other" : "pe-anchor"}
              transform={"translate(" + pixels(point.x) + " " + pixels(point.y) + ")"}
            >
              <title>{key + " · " + label}</title>
              <line x2={dx} y2={dy} />
              <circle r="4" />
              <rect x={dx - radius} y={dy - 11} width={radius * 2} height="21" rx="6" />
              <text x={dx} y={dy + 4} textAnchor="middle">
                {key}
              </text>
            </g>
          );
        })}
        {[0, -1, 1].map((i) => (
          <g key={i} transform={"translate(" + (x + i * w) + " " + y + ")"}>
            <Layer room={room} w={w} h={h} selected={selection} />
            {proposal && <Layer room={proposal} w={w} h={h} selected={null} ghost />}
          </g>
        ))}
      </g>
    </>
  );
});

type Drag = {
  pointer: number;
  x: number;
  y: number;
  target?: Selection;
  moving: boolean;
  view: View;
  panOnly: boolean;
};
type CanvasProps = Common & {
  view: View;
  setView: (v: View) => void;
  half?: UV;
  add: boolean;
  readOnly: boolean;
  onClickAt: (point: UV, target?: Selection) => void;
  onMove: (id: string, end: End, p: UV) => void;
  onDragging: (busy: boolean) => void;
  onHover?: (p: UV) => void;
};

function pointIn(element: Element, event: { clientX: number; clientY: number }) {
  const rect = element.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function selectionAt(element: EventTarget): Selection | undefined {
  const data = (element as Element).closest<SVGElement>("[data-pair]")?.dataset;
  const { pair, part } = data ?? {};
  if (pair && (part === "top" || part === "bottom" || part === "wall")) return { id: pair, part };
}

export function Panorama(props: CanvasProps) {
  const { view, setView, add, readOnly, half, onMove, onClickAt, onDragging, onHover, lang } =
    props;
  const t = labels(lang);
  const ref = useRef<SVGSVGElement>(null);
  const size = useMeasure(ref);
  const frame = useMemo(() => layout(size, view), [size, view]);
  const drag = useRef<Drag | null>(null);
  const [cursor, setCursor] = useState<UV | null>(null);
  const photo = usePhoto(props.src, lang);
  const [moving, setMoving] = useState<Selection | "pan" | null>(null);
  // A drag is transient. Only pointer release sends an edit to history and storage.
  const display = useMemo(() => {
    if (!cursor || !moving || moving === "pan" || moving.part === "wall") return props.room;
    return surfaces(reposition(props.room.ring, moving.id, moving.part, cursor));
  }, [moving, cursor, props.room]);
  const tip = cursor ? toScreen(frame, cursor) : null;
  const start = half ? toScreen(frame, half) : null;
  const reset = () => {
    drag.current = null;
    onDragging(false);
    setMoving(null);
  };
  useLayoutEffect(() => {
    const el = ref.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (drag.current) return;
      const { x, y } = pointIn(el, e);
      setView(zoom(size, view, Math.exp(-Math.sign(e.deltaY) * 0.18), x, y));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [view, size, setView]);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && drag.current) {
        e.stopPropagation();
        reset();
      }
    }
    window.addEventListener("keydown", escape, true);
    const loseFocus = () => {
      if (drag.current) reset();
    };
    window.addEventListener("blur", loseFocus);
    return () => {
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", loseFocus);
    };
  });
  const pointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!photo.ready || drag.current) return;
    const p = pointIn(e.currentTarget, e);
    if (!toWorld(frame, p.x, p.y)) return;
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = {
      pointer: e.pointerId,
      ...p,
      moving: false,
      view,
      target: selectionAt(e.target),
      panOnly: e.button !== 0 || e.shiftKey,
    };
  };
  const pointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const { x, y } = pointIn(e.currentTarget, e);
    const d = drag.current;
    if (d && d.pointer !== e.pointerId) return;
    const uv = toWorld(frame, x, y, !!d);
    setCursor(uv);
    if (uv) onHover?.(uv);
    if (!d || (!d.moving && Math.hypot(x - d.x, y - d.y) < 4)) return;
    const justStarted = !d.moving;
    d.moving = true;
    if (d.target && d.target.part !== "wall" && !add && !d.panOnly && !readOnly) {
      setMoving(d.target);
      onDragging(true);
      if (justStarted) props.onSelect(d.target);
    } else {
      setMoving("pan");
      setView(pan(size, d.view, x - d.x, y - d.y));
    }
  };
  const pointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    const { x, y } = pointIn(e.currentTarget, e);
    const uv = toWorld(frame, x, y, d.moving);
    reset();
    if (!uv || d.panOnly) return;
    if (!d.moving) {
      if (Math.hypot(x - d.x, y - d.y) < 4) onClickAt(uv, d.target);
    } else if (d.target && d.target.part !== "wall" && !add && !readOnly) {
      onMove(d.target.id, d.target.part, uv);
    }
  };
  return (
    <div className="pe-panorama">
      <svg
        ref={ref}
        aria-label={t("全景图", "Panorama")}
        aria-busy={photo.loading}
        aria-disabled={!photo.ready}
        data-testid="panorama"
        tabIndex={0}
        className={moving === "pan" ? "pe-grabbing" : add ? "pe-adding" : "pe-selecting"}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerLeave={() => !drag.current && setCursor(null)}
        onPointerCancel={reset}
        onLostPointerCapture={() => {
          if (drag.current) reset();
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <PanoramaImage
          room={display}
          anchors={props.anchors}
          src={props.src}
          proposal={props.proposal}
          selection={props.selection}
          frame={frame}
          onLoad={photo.onLoad}
          onError={photo.onError}
        />
        {start && (
          <g className="pe-ghost">
            <line x1={start.x} x2={start.x} y1={frame.y} y2={frame.y + frame.h} />
            <circle cx={start.x} cy={start.y} r="5" />
          </g>
        )}
        {tip && moving !== "pan" && (add || moving) && (
          <g transform={"translate(" + tip.x + " " + tip.y + ")"} className="pe-cursor">
            <path d="M-17 0h12m10 0h12M0 -17v12m0 10v12" />
            <circle r="2" />
          </g>
        )}
      </svg>
      {photo.message}
    </div>
  );
}

export function Loupe(props: Common & { point: UV; scale: number; onPick?: (point: UV) => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const photo = usePhoto(props.src, props.lang);
  const size = useMeasure(ref);
  const view = focus(
    size,
    props.point,
    props.scale / Math.max(1, Math.min(size.width, size.height * 2)),
  );
  const frame = layout(size, view);
  const pos = toScreen(frame, props.point);
  return (
    <>
      <svg
        ref={ref}
        className="pe-loupe"
        aria-busy={photo.loading}
        aria-disabled={!photo.ready}
        onClick={(e) => {
          if (!photo.ready) return;
          const { x, y } = pointIn(e.currentTarget, e);
          const world = toWorld(frame, x, y);
          if (world) props.onPick?.(world);
        }}
      >
        <PanoramaImage {...props} frame={frame} onLoad={photo.onLoad} onError={photo.onError} />
        <g className="pe-ghost" transform={"translate(" + pos.x + " " + pos.y + ")"}>
          <path d="M-24 0h13m22 0h13M0 -24v13m0 22v13" />
        </g>
      </svg>
      {photo.message}
    </>
  );
}
