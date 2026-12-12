import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, Diamond, Layers2, Minus, Plus, RotateCcw } from "lucide-react";
import type { Comparison, Corner, Input } from "../consensus/types.ts";
import type { Lang, Pair, Ring, UV } from "../model.ts";
import { delta, project } from "../geometry/index.ts";
import { sampleWall, surfaces } from "../editor/projections.ts";
import { useMeasure } from "../editor/shared.tsx";
import {
  cornerLabels,
  FULL,
  layout,
  pan,
  planLabels,
  toScreen,
  unfold,
  zoom,
  type Frame,
  type View,
} from "../editor/viewport.ts";
import type { Text } from "../ui/common.tsx";
import { media } from "../ui/bridge.ts";
import "./evidenceMap.css";

type Props = {
  comparison: Comparison;
  a?: string;
  b?: string;
  person?: string;
  t: Text;
  lang: Lang;
  onCorner: (id: string) => void;
  onPerson: (participantId: string) => void;
};

type Mark = {
  pair: Pair;
  group?: Corner;
  number: number;
  participant?: string;
  index?: number;
  slot?: "A" | "B";
};

function markers({ comparison, a, b }: Props, person: Input | undefined, rejected: boolean) {
  const groups = comparison.groups.map((group, i) => ({
    group,
    number: i + 1,
    slot: group.id === a ? ("A" as const) : group.id === b ? ("B" as const) : undefined,
  }));
  if (person) {
    const byIndex = new Map(
      groups.flatMap((item) => {
        const member = item.group.members.find((m) => m.recordId === person.recordId);
        return member ? [[member.index, item] as const] : [];
      }),
    );
    return person.ring.pairs.map<Mark>((pair, index) => ({
      pair,
      index,
      participant: person.participantId,
      number: index + 1,
      ...byIndex.get(index),
    }));
  }
  return groups.flatMap<Mark>((item) => {
    const { group } = item;
    if (!group.selected && !rejected && !item.slot) return [];
    if (group.pair) return [{ ...item, pair: group.pair }];
    // If a group's longitude cannot be resolved, only its observations have a location.
    return group.members.map((m) => ({
      ...item,
      pair: m.pair,
      participant: m.participantId,
      index: m.index,
    }));
  });
}

function outline(ring: Ring) {
  const room = surfaces(ring);
  const path = (points: UV[]) => "M" + points.map((p) => p.u + " " + p.v).join("L");
  const walls = room.walls.map((w) => {
    const { top, bottom } = sampleWall(w);
    return { id: w.id, d: path(top) + path(bottom) };
  });
  const columns = ring.pairs.map((p) => path(unfold([p.top, p.bottom]))).join("");
  return { room, walls, columns };
}
type Outline = ReturnType<typeof outline> & { active?: string };
type Sample = { participantId: string; pair: Pair };

function highlight(shape: Outline | undefined, marks: Mark[]): Outline | undefined {
  const ends = marks.filter((m) => m.slot).map((m) => m.pair.id);
  if (!shape || ends.length !== 2) return shape;
  // Never infer a segment between two selected but non-adjacent observations.
  const { pairs } = shape.room.ring;
  const start = pairs.find(
    (p, i) => ends.includes(p.id) && ends.includes(pairs[(i + 1) % pairs.length].id),
  );
  return { ...shape, active: start?.id };
}

function Photo({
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
  children: ReactNode;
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
        <g className="em-lines" transform={`translate(${x} ${y}) scale(${w} ${h})`}>
          <g id={lines}>
            {layers.map((layer, i) => (
              <path
                key={i}
                className="em-sample"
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

function MarkButton({
  mark,
  t,
  plan = false,
  select,
  children,
}: {
  mark: Mark;
  t: Text;
  plan?: boolean;
  select: (m: Mark) => void;
  children: ReactNode;
}) {
  const { group, participant, index, number, slot } = mark;
  const name = (group ? "C" : "") + number;
  const ambiguous = group && !group.pair;
  const suffix = ambiguous ? " · " + participant : "";
  const title = [
    name,
    group && (group.selected ? t("入选", "Selected") : t("落选", "Not selected")),
    participant && participant + t(" · 第 ", " · corner ") + (index! + 1) + t(" 角", ""),
    ambiguous && t("位置未定，显示成员原点", "Unresolved location. Showing observations."),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <g
      role="button"
      tabIndex={0}
      className="em-mark"
      data-slot={slot}
      data-dropped={!!group && !group.selected}
      aria-pressed={!!slot}
      aria-label={
        (plan ? t("俯视选角 ", "Select in plan ") : t("全景选角 ", "Select in panorama ")) +
        name +
        suffix
      }
      onClick={() => select(mark)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          select(mark);
        }
      }}
    >
      <title>{title}</title>
      {children}
    </g>
  );
}

function Panorama({
  marks,
  primary,
  layers,
  src,
  view,
  setView,
  select,
  t,
}: {
  marks: Mark[];
  primary?: Outline;
  layers: Outline[];
  src: string;
  view: View;
  setView: (v: View) => void;
  select: (m: Mark) => void;
  t: Text;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const size = useMeasure(ref);
  const frame = layout(size, view);
  const drag = useRef<{ x: number; y: number; view: View; id: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const offsets = cornerLabels(
    marks.map((m) => m.pair),
    frame.w,
    frame.h,
  );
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
          {marks.map((m, i) => {
            const top = toScreen(frame, m.pair.top),
              bottom = toScreen(frame, m.pair.bottom);
            const text = m.slot ?? String(m.number);
            const half = Math.max(10, text.length * 4 + 4);
            const labelX = Math.min(
              frame.right - half - 2,
              Math.max(frame.left + half + 2, top.x + offsets[i].x),
            );
            const labelY = top.y + offsets[i].y;
            const dx = delta(m.pair.top.u, m.pair.bottom.u) * frame.w;
            return (
              <MarkButton key={i} mark={m} select={select} t={t}>
                {[-1, 0, 1].map((offset) => {
                  const x = top.x + offset * frame.w;
                  if (Math.max(x, x + dx) < frame.left || Math.min(x, x + dx) > frame.right)
                    return null;
                  return (
                    <line
                      key={offset}
                      className="em-vertical"
                      x1={x}
                      y1={top.y}
                      x2={x + dx}
                      y2={bottom.y}
                    />
                  );
                })}
                <circle className="em-end" cx={top.x} cy={top.y} r="4" />
                <circle className="em-end" cx={bottom.x} cy={bottom.y} r="4" />
                {top.x >= frame.left && top.x <= frame.right && (
                  <>
                    <line className="em-leader" x1={top.x} y1={top.y} x2={labelX} y2={labelY} />
                    <rect x={labelX - half} y={labelY - 9} width={2 * half} height="18" rx="5" />
                    <text x={labelX} y={labelY + 4}>
                      {text}
                    </text>
                  </>
                )}
              </MarkButton>
            );
          })}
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

function Plan({
  marks,
  primary,
  select,
  t,
}: {
  marks: Mark[];
  primary?: Outline;
  select: (m: Mark) => void;
  t: Text;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const { width, height } = useMeasure(ref);
  const visible = marks.flatMap((mark) => {
    const p = project(mark.pair);
    return p ? [{ ...p, mark }] : [];
  });
  const xs = [0, ...visible.map((p) => p.x)],
    zs = [0, ...visible.map((p) => p.z)];
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.min(...zs),
    bottom = Math.max(...zs);
  const scale = Math.max(
    0,
    Math.min((width - 48) / (right - left || 1), (height - 40) / (bottom - top || 1)),
  );
  const x = (n: number) => width / 2 + (n - (left + right) / 2) * scale;
  const y = (n: number) => height / 2 + (n - (top + bottom) / 2) * scale;
  const labelsAt = planLabels(
    visible.map((p) => ({ x: x(p.x), y: y(p.z) })),
    width,
    height,
  );
  const room = primary?.room;
  const closure = room?.closure;
  return (
    <div className="em-plan">
      <div className="em-subhead">
        <b>{t("俯视", "Plan")}</b>
        {closure && <span>{t("虚线为封口", "Dashed closure")}</span>}
      </div>
      <svg ref={ref} aria-label={t("复核俯视图", "Review plan")}>
        {room && !!room.faces.length && (
          <polygon points={room.points.map((p) => x(p!.x) + "," + y(p!.z)).join(" ")} />
        )}
        {room?.walls.map((w) => (
          <line
            data-wall={w.id}
            data-active={primary?.active === w.id}
            key={w.id}
            x1={x(w.a.x)}
            y1={y(w.a.z)}
            x2={x(w.b.x)}
            y2={y(w.b.z)}
          />
        ))}
        {closure && (
          <line
            data-virtual={closure.id}
            data-active={primary?.active === closure.id}
            x1={x(closure.a.x)}
            y1={y(closure.a.z)}
            x2={x(closure.b.x)}
            y2={y(closure.b.z)}
          />
        )}
        <circle className="em-camera" cx={x(0)} cy={y(0)} r="3">
          <title>{t("相机", "Camera")}</title>
        </circle>
        {visible.map(({ x: xx, z, mark: m }, i) => {
          const px = x(xx),
            py = y(z);
          return (
            <MarkButton key={i} plan mark={m} select={select} t={t}>
              <circle cx={px} cy={py} r="10" fill="transparent" />
              <circle className="em-end" cx={px} cy={py} r="4" />
              <text x={px + labelsAt[i].x} y={py + labelsAt[i].y}>
                {m.slot ?? m.number}
              </text>
            </MarkButton>
          );
        })}
      </svg>
    </div>
  );
}

function Detail({
  side,
  point,
  samples,
  layers,
  original,
  level,
  src,
  t,
  onPerson,
  consensus,
  active,
  hover,
}: {
  side: "top" | "bottom";
  point: Pair;
  samples: Sample[];
  layers: Outline[];
  original: boolean;
  level: number;
  src: string;
  t: Text;
  onPerson: Props["onPerson"];
  consensus: boolean;
  active: string;
  hover: (id: string) => void;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const size = useMeasure(ref);
  const label = side === "top" ? t("上点", "Top") : t("下点", "Bottom");
  const position = (p: Pair) => (original ? p[side].original : p[side]);
  const center = consensus ? point[side] : position(point);
  // The shortest wrapped offset keeps a cluster together at the photograph seam.
  let width = 3000;
  for (const { pair } of samples) {
    const p = position(pair);
    const du = Math.abs(delta(center.u, p.u)),
      dv = Math.abs(center.v - p.v);
    if (du) width = Math.min(width, (size.width / 2 - 12) / du);
    if (dv) width = Math.min(width, (size.height - 24) / dv);
  }
  const scale = Math.max(size.width, 2 * size.height, width * level);
  const frame = layout(size, { ...center, zoom: scale / Math.min(size.width, size.height * 2) });
  const origin = toScreen(frame, center);
  return (
    <div className="em-detail">
      <svg
        ref={ref}
        aria-label={side === "top" ? t("上点放大", "Top detail") : t("下点放大", "Bottom detail")}
      >
        <Photo src={src} frame={frame} layers={original ? [] : layers}>
          {consensus && (
            <path className="em-median" d={`M${origin.x} ${origin.y - 10}l10 10 -10 10 -10 -10Z`} />
          )}
          {samples.map(({ participantId, pair }) => {
            const p = position(pair),
              pos = toScreen(frame, p);
            return (
              <circle
                key={participantId}
                className="em-observation"
                role="button"
                tabIndex={0}
                data-member={participantId}
                aria-label={t(
                  "查看 " + participantId + " 的" + label,
                  "View " + participantId + " " + label.toLowerCase(),
                )}
                cx={pos.x}
                cy={pos.y}
                r="4.5"
                data-active={participantId === active}
                onPointerEnter={() => hover(participantId)}
                onPointerLeave={() => hover("")}
                onFocus={() => hover(participantId)}
                onBlur={() => hover("")}
                onClick={() => onPerson(participantId)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onPerson(participantId);
                  }
                }}
              >
                <title>
                  {participantId +
                    " · " +
                    label +
                    " (" +
                    p.u.toFixed(5) +
                    ", " +
                    p.v.toFixed(5) +
                    ")"}
                </title>
              </circle>
            );
          })}
        </Photo>
      </svg>
      <span>{label}</span>
    </div>
  );
}

export function EvidenceMap(props: Props) {
  return <Scene key={props.comparison.assetId} {...props} />;
}

function Scene(props: Props) {
  const { comparison: c, person, a, b, onPerson, onCorner, lang, t } = props;
  const [view, setView] = useState(FULL);
  const [rejected, setRejected] = useState(false);
  const [layers, setLayers] = useState(false);
  const [original, setOriginal] = useState(false);
  const [level, setLevel] = useState(1);
  const [inspect, setInspect] = useState("");
  const [hovered, hover] = useState("");
  const [individualIndex, setIndex] = useState(0);
  const src = media(c.assetId);
  const input = c.inputs.find((item) => item.participantId === person);
  const marks = markers(props, input, rejected);
  const rejectedCount = c.groups.filter((g) => !g.selected).length;
  const outlines = useMemo(
    () => new Map(c.inputs.map((p) => [p.participantId, outline(p.ring)])),
    [c.inputs],
  );
  const collective = useMemo(() => c.ring && outline(c.ring), [c.ring]);
  const primary = highlight(input ? outlines.get(input.participantId) : collective, marks);
  const selected = inspect && (a === inspect || b === inspect) ? inspect : (b ?? a);
  const group = c.groups.find((g) => g.id === selected);
  const marker = group
    ? marks.find((m) => m.group?.id === group.id)
    : (marks[individualIndex] ?? marks[0]);
  const samples: Sample[] = marker
    ? input
      ? [{ participantId: input.participantId, pair: marker.pair }]
      : (marker.group?.members ?? [])
    : [];
  const overlay = !input && layers ? [...outlines.values()] : [];
  const contributors = overlay.length
    ? overlay
    : samples.map((p) => outlines.get(p.participantId)!);
  const active = samples.some((m) => m.participantId === hovered) ? hovered : "";
  const choose = (m: Mark) => {
    if (m.group) {
      setInspect("");
      onCorner(m.group.id);
    } else setIndex(m.index ?? 0);
    if (view.zoom > 1)
      setView({
        zoom: view.zoom,
        u: m.pair.top.u,
        v: (m.pair.top.v + m.pair.bottom.v) / 2,
      });
  };
  const title = input
    ? input.participantId
    : c.ring
      ? c.source === "adjusted"
        ? t("调整后轮廓", "Adjusted outline")
        : t("算法轮廓", "Algorithm outline")
      : c.groups.length
        ? t("角组 · 未成环", "Groups only")
        : t("个人对照", "Individuals");
  const fit = (factor: number) => setView(zoom({ width: 2, height: 1 }, view, factor));
  return (
    <div className="ev-map" lang={lang}>
      <div className="em-bar">
        {input && c.N >= c.algorithm.minimumPeople && (
          <button
            type="button"
            aria-label={t("返回汇总", "Back to summary")}
            onClick={() => onPerson("")}
          >
            <ChevronLeft />
            {t("汇总", "Summary")}
          </button>
        )}
        <strong className="clip" title={input ? input.revisionId : c.issues[0]?.[lang]}>
          {title}
        </strong>
        {!input && !!rejectedCount && (
          <button
            type="button"
            aria-label={t("显示落选角", "Show rejected corners")}
            aria-pressed={rejected}
            onClick={() => setRejected(!rejected)}
          >
            <Diamond />
            {t("落选角 ", "Rejected ") + rejectedCount}
          </button>
        )}
        {!input && c.N > 0 && (
          <button type="button" aria-pressed={layers} onClick={() => setLayers(!layers)}>
            <Layers2 />
            {t("叠加原答", "Responses")}
          </button>
        )}
        <span className="em-spacer" />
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
      </div>
      <Panorama
        marks={marks}
        primary={primary}
        layers={overlay}
        src={src}
        view={view}
        setView={setView}
        select={choose}
        t={t}
      />
      <div className="em-bottom">
        <Plan marks={marks} primary={primary} select={choose} t={t} />
        <div className="em-lenses">
          <div className="em-subhead">
            {group
              ? [a, b].map(
                  (id, i) =>
                    id && (
                      <button
                        type="button"
                        key={id}
                        aria-pressed={selected === id}
                        onClick={() => setInspect(id)}
                      >
                        {(i === 0 ? "A" : "B") +
                          " · C" +
                          (c.groups.findIndex((g) => g.id === id) + 1)}
                      </button>
                    ),
                )
              : marker && <b>{(marker.group ? "C" : t("角 ", "Corner ")) + marker.number}</b>}
            {marker && (
              <>
                <span className="em-spacer" />
                <button
                  type="button"
                  aria-label={t("首次点击", "First clicks")}
                  aria-pressed={original}
                  onClick={() => setOriginal(!original)}
                >
                  {t("首次点击", "First clicks")}
                </button>
                <button
                  type="button"
                  disabled={level <= 0.5}
                  aria-label={t("缩小细节", "Zoom detail out")}
                  onClick={() => setLevel(level / 2)}
                >
                  <Minus />
                </button>
                <button
                  type="button"
                  disabled={level >= 8}
                  aria-label={t("放大细节", "Zoom detail in")}
                  onClick={() => setLevel(level * 2)}
                >
                  <Plus />
                </button>
              </>
            )}
          </div>
          {marker ? (
            <>
              <div className="em-patches">
                {(["top", "bottom"] as const).map((side) => (
                  <Detail
                    key={side}
                    side={side}
                    point={marker.pair}
                    samples={samples}
                    layers={contributors}
                    consensus={!input && !!marker.group?.pair}
                    original={original}
                    level={level}
                    src={src}
                    t={t}
                    onPerson={onPerson}
                    active={active}
                    hover={hover}
                  />
                ))}
              </div>
              <div className="em-caption">
                {!input && marker.group?.pair && (
                  <span className="em-center-key">
                    <i />
                    {t("汇总位置", "Median")}
                  </span>
                )}
                <span>
                  <i />
                  {original ? t("首次点击", "First clicks") : t("首稿端点", "Submitted points")}
                </span>
                <span className="em-spacer" />
                <span className="clip">
                  {active ||
                    (!a && c.groups.length
                      ? t("依次选 A、B 核对墙段", "Pick A then B to inspect")
                      : group && !group.pair
                        ? t("位置未定", "No median")
                        : input
                          ? t("个人原答", "Individual")
                          : t("点端点看个人原答", "Select a point to isolate"))}
                </span>
              </div>
            </>
          ) : (
            <p>
              {input && group
                ? t("此人没有对应角点。", "No matching point in this response.")
                : c.inputs.length
                  ? t("选一位参与者查看首稿。", "Select a participant to inspect a response.")
                  : t("没有可比答卷。", "No eligible responses.")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
