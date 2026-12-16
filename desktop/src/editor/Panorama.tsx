import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { UV } from "../model.ts";
import { delta } from "../geometry/index.ts";
import { reposition, type End, type Selection } from "./editing.ts";
import { drawingSurfaces, sampleWall, type Room } from "./projections.ts";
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

type LayerProps = {
  room: Room;
  w: number;
  h: number;
  selected: Selection | null;
  ghost?: boolean;
  snapping?: boolean;
};
const pixels = (value: number) => Math.round(value * 100) / 100;
const endRadius = 3.5;
const ends = ["top", "bottom"] as const;
const Layer = memo(function Layer({ room, w, h, selected, ghost, snapping }: LayerProps) {
  const points = (path: UV[]) => path.map((p) => pixels(p.u * w) + "," + pixels(p.v * h)).join(" ");
  const tags = useMemo(
    () => (ghost ? [] : cornerLabels(room.ring.pairs, w, h)),
    [ghost, room.ring, w, h],
  );
  const walls = useMemo(
    () => room.walls.map((wall) => ({ id: wall.id, ...sampleWall(wall) })),
    [room],
  );
  // Draw every wrapped wall below every handle, including across the panorama seam.
  function copies(content: ReactNode) {
    return [0, -1, 1].map((i) => (
      <g key={i} data-copy={i} transform={"translate(" + i * w + " 0)"}>
        {content}
      </g>
    ));
  }
  return (
    <g className={ghost ? "pe-overlay" : "pe-drawing"}>
      {copies(
        walls.map((wall) => (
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
        )),
      )}
      {copies(
        room.ring.pairs.map((p, i) => {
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
              {ends.map((part) => (
                <g
                  key={part}
                  data-pair={p.id}
                  data-part={part}
                  transform={
                    "translate(" + pixels(p[part].u * w) + " " + pixels(p[part].v * h) + ")"
                  }
                >
                  {part === "top" && tag && tag.x !== 0 && (
                    <line x2={tag.x} y2={tag.y} className="pe-leader" />
                  )}
                  {picked && ghost && !snapping && selected?.part === part && (
                    <circle r="8" className="pe-fit-focus" />
                  )}
                  {picked && (snapping || (!ghost && selected?.part === part)) && (
                    <circle r="8" className="pe-target" />
                  )}
                  {picked && snapping && <path d="M-17 0h10M7 0h10" className="pe-fixed" />}
                  <circle r={ghost ? 3 : endRadius} className="pe-end" />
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
        }),
      )}
    </g>
  );
});

type ImageProps = Pick<Common, "room" | "proposal" | "selection" | "src" | "anchors"> & {
  frame: Frame;
  snapped?: Selection | null;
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
  snapped = null,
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
        <g transform={"translate(" + x + " " + y + ")"}>
          <Layer room={room} w={w} h={h} selected={selection} />
          {proposal && (
            <Layer
              room={proposal}
              w={w}
              h={h}
              selected={snapped ?? (proposal.moved ? selection : null)}
              ghost
              snapping={!!snapped}
            />
          )}
        </g>
      </g>
    </>
  );
});

type Handle = { id: string; part: End };
type Motion = Handle | "pan" | "stroke";
type Drag = {
  pointer: number;
  x: number;
  y: number;
  target?: Selection;
  moving?: Motion;
  offset?: { x: number; y: number };
  start: UV;
  view: View;
  panOnly: boolean;
};
type CanvasProps = Common & {
  field?: UV[];
  view: View;
  setView: (v: View) => void;
  half?: UV;
  sameX?: boolean;
  add: boolean;
  readOnly: boolean;
  snap?: { id: string; apply: () => void };
  onClickAt: (point: UV, target?: Selection) => void;
  onStroke: (top: UV, bottomV: number) => void;
  onMove: (id: string, end: End, p: UV) => void;
  onCeiling?: (id: string, v: number) => void;
  onDragging: (busy: boolean) => void;
  loupe?: { host: HTMLDivElement; width: number } | null;
};

function pointIn(element: Element, event: { clientX: number; clientY: number }) {
  const rect = element.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function hitAt(
  element: Element,
  start: UV,
  frame: Frame,
  room: Room,
): Pick<Drag, "target" | "offset"> {
  const { pair, part } = element.closest<SVGElement>("[data-pair]")?.dataset ?? {};
  if (!pair) return {};
  if (part === "wall") return { target: { id: pair, part } };
  // Transparent hit circles overlap at short walls. Only a number owns its click outright.
  const label = element.closest(".pe-index");
  let nearest = Infinity;
  let hit: Pick<Drag, "target" | "offset"> = {};
  for (const p of room.ring.pairs) {
    for (const end of ends) {
      if (label && (pair !== p.id || end !== "top")) continue;
      const x = delta(start.u, p[end].u) * frame.w;
      const y = (p[end].v - start.v) * frame.h;
      const distance = Math.hypot(x, y);
      if (distance >= nearest) continue;
      nearest = distance;
      hit = {
        target: { id: p.id, part: end },
        offset: distance > endRadius ? { x, y } : undefined,
      };
    }
  }
  return hit;
}

export function Panorama(props: CanvasProps) {
  const { view, setView, add, readOnly, half, onMove, onClickAt, onDragging, lang } = props;
  const t = labels(lang);
  const ref = useRef<SVGSVGElement>(null);
  const size = useMeasure(ref);
  const frame = useMemo(() => layout(size, view), [size, view]);
  const drag = useRef<Drag | null>(null);
  const [cursor, setCursor] = useState<UV | null>(null);
  const photo = usePhoto(props.src, lang);
  const [moving, setMoving] = useState<Motion | null>(null);
  const [alt, setAlt] = useState(false);
  function nearSnap(handle: Handle, point: UV, free: boolean) {
    if (free || props.snap?.id !== handle.id) return false;
    const end = props.proposal?.ring.pairs.find((p) => p.id === handle.id)?.[handle.part];
    if (!end) return false;
    return Math.hypot(delta(point.u, end.u) * frame.w, (point.v - end.v) * frame.h) <= 8;
  }
  const handle = typeof moving === "string" ? null : moving;
  const snapped = handle && cursor && nearSnap(handle, cursor, alt) ? handle : null;
  // A drag is transient. Only pointer release sends an edit to history and storage.
  const display = useMemo(() => {
    if (props.onCeiling || snapped || !cursor || !handle) return props.room;
    const ring = reposition(props.room.ring, handle.id, handle.part, cursor, props.sameX);
    return drawingSurfaces(ring, props.anchors?.[0]);
  }, [handle, cursor, props.room, props.sameX, props.anchors, props.onCeiling, snapped]);
  const pointer = cursor && half && props.sameX ? { u: half.u, v: cursor.v } : cursor;
  const tip = pointer && toScreen(frame, pointer);
  const start = half ? toScreen(frame, half) : moving === "stroke" ? drag.current : null;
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
    function dragKey(e: KeyboardEvent) {
      if (!drag.current) return;
      if (e.key === "Alt") setAlt(e.type === "keydown");
      if (e.key === "Escape" && e.type === "keydown") {
        e.stopPropagation();
        reset();
      }
    }
    window.addEventListener("keydown", dragKey, true);
    window.addEventListener("keyup", dragKey, true);
    const loseFocus = () => {
      if (drag.current) reset();
    };
    window.addEventListener("blur", loseFocus);
    return () => {
      window.removeEventListener("keydown", dragKey, true);
      window.removeEventListener("keyup", dragKey, true);
      window.removeEventListener("blur", loseFocus);
    };
  });
  const pointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!photo.ready || drag.current) return;
    const p = pointIn(e.currentTarget, e);
    const start = toWorld(frame, p.x, p.y);
    if (!start) return;
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const target = e.target as Element;
    const layer = props.onCeiling && target.closest(".pe-overlay") ? props.proposal : props.room;
    drag.current = {
      pointer: e.pointerId,
      ...p,
      start,
      view,
      ...hitAt(target, start, frame, layer ?? props.room),
      panOnly: e.button !== 0 || e.shiftKey,
    };
  };
  function dragPoint(d: Drag, x: number, y: number) {
    if (d.moving === "stroke") return toWorld(frame, d.x, y, true);
    return toWorld(frame, x + (d.offset?.x ?? 0), y + (d.offset?.y ?? 0), true);
  }
  const pointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (d ? d.pointer !== e.pointerId : !add) return;
    const { x, y } = pointIn(e.currentTarget, e);
    // Tick adjustments can be smaller than the normal pan/click threshold.
    const tick =
      props.snap && d?.target?.id === props.snap.id && d.target.part !== "wall" && !d.panOnly;
    const ceiling = props.onCeiling && d?.target?.part === "top";
    const moved =
      d &&
      (ceiling && !d.panOnly
        ? Math.abs(y - d.y) >= 1
        : Math.hypot(x - d.x, y - d.y) >= (tick ? 1 : 4));
    if (d && !d.moving && moved) {
      d.moving = "pan";
      if (!d.panOnly && !readOnly) {
        if (add && !half) d.moving = "stroke";
        else if (!add && d.target && d.target.part !== "wall" && (!props.onCeiling || ceiling)) {
          const { id, part } = d.target;
          d.moving = { id, part };
          props.onSelect(d.target);
        }
      }
      setMoving(d.moving);
      if (d.moving !== "pan") onDragging(true);
    }
    if (d?.moving === "pan") {
      setView(pan(size, d.view, x - d.x, y - d.y));
      return;
    }
    const uv = d ? dragPoint(d, x, y) : toWorld(frame, x, y);
    if (uv && d?.moving && typeof d.moving !== "string" && props.onCeiling) {
      props.onCeiling(d.moving.id, uv.v);
      return;
    }
    if (d && props.snap) setAlt(e.altKey);
    setCursor(uv);
  };
  const pointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    const { x, y } = pointIn(e.currentTarget, e);
    reset();
    if (d.panOnly || d.moving === "pan") return;
    if (d.moving === "stroke") {
      const foot = toWorld(frame, d.x, y);
      if (foot && y - d.y >= 4 && add) props.onStroke(d.start, foot.v);
      return;
    }
    const uv = d.moving ? dragPoint(d, x, y) : toWorld(frame, x, y);
    if (!uv) return;
    if (!d.moving) {
      if (Math.hypot(x - d.x, y - d.y) < 4) onClickAt(uv, d.target);
    } else if (!readOnly) {
      if (nearSnap(d.moving, uv, e.altKey)) props.snap?.apply();
      else onMove(d.moving.id, d.moving.part, uv);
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
        data-ceiling={!!props.onCeiling}
        tabIndex={0}
        className={moving === "pan" ? "pe-grabbing" : add ? "pe-adding" : "pe-selecting"}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerLeave={() => !drag.current && !(add && props.loupe) && setCursor(null)}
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
          snapped={snapped}
          selection={props.selection}
          frame={frame}
          onLoad={photo.onLoad}
          onError={photo.onError}
        />
        {props.field &&
          [-1, 0, 1].map((i) => (
            <polyline
              key={i}
              pointerEvents="none"
              stroke="white"
              fill="none"
              strokeDasharray="4 4"
              points={props
                .field!.map((p) => frame.x + (p.u + i) * frame.w + "," + (frame.y + p.v * frame.h))
                .join(" ")}
            />
          ))}
        {start && (
          <g className="pe-ghost">
            <line x1={start.x} x2={start.x} y1={frame.y} y2={frame.y + frame.h} />
            {(moving === "stroke" || props.sameX) && tip && tip.y > start.y && (
              <path className="pe-stroke" d={`M${start.x} ${start.y}V${tip.y}`} />
            )}
            <circle cx={start.x} cy={start.y} r={endRadius} />
          </g>
        )}
        {tip && moving !== "pan" && (add || moving) && (
          <g transform={"translate(" + tip.x + " " + tip.y + ")"} className="pe-cursor">
            <path d="M-17 0h12m10 0h12M0 -17v12m0 10v12" />
            <circle r="1" stroke="none" />
          </g>
        )}
      </svg>
      {photo.message}
      {/* Both views use the same transient geometry. Only pointer-up edits the drawing. */}
      {props.loupe &&
        createPortal(
          <Loupe
            {...props}
            room={display}
            pointer={pointer}
            snapped={snapped}
            width={props.loupe.width}
          />,
          props.loupe.host,
        )}
    </div>
  );
}

function Loupe(props: CanvasProps & { pointer: UV | null; snapped: Handle | null; width: number }) {
  const { add, half, selection, snapped, room, proposal } = props;
  const layer = snapped || props.onCeiling ? proposal : room;
  const active = layer?.ring.pairs.find((p) => p.id === selection?.id);
  const point =
    (add ? (props.pointer ?? half) : active?.[selection?.part === "top" ? "top" : "bottom"]) ??
    props.view;
  const ref = useRef<SVGSVGElement>(null);
  const photo = usePhoto(props.src, props.lang);
  const size = useMeasure(ref);
  const view = focus(
    size,
    point,
    Math.max(960, props.width * 3) / Math.max(1, Math.min(size.width, size.height * 2)),
  );
  const frame = layout(size, view);
  const pos = toScreen(frame, point);
  return (
    <>
      <svg
        ref={ref}
        className="pe-loupe"
        aria-busy={photo.loading}
        aria-disabled={!photo.ready}
        onClick={(e) => {
          if (!photo.ready || props.readOnly) return;
          const { x, y } = pointIn(e.currentTarget, e);
          // The crosshair can sit between CSS pixels on a scaled display.
          if (props.onCeiling && Math.abs(y - pos.y) < 1) return;
          const world = toWorld(frame, x, y);
          if (!world) return;
          if (add) props.onClickAt(world);
          else if (selection && selection.part !== "wall")
            props.onMove(selection.id, selection.part, world);
        }}
      >
        <PanoramaImage {...props} frame={frame} onLoad={photo.onLoad} onError={photo.onError} />
        <g className="pe-ghost" transform={"translate(" + pos.x + " " + pos.y + ")"}>
          {half && props.sameX && <line y1={-pos.y} y2={size.height - pos.y} />}
          <path d="M-24 0h13m22 0h13M0 -24v13m0 22v13" />
        </g>
      </svg>
      {photo.message}
    </>
  );
}
