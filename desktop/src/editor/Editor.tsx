import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Crosshair,
  CheckSquare,
  Square,
  DraftingCompass,
  Eye,
  EyeOff,
  Hand,
  Minus,
  MousePointer2,
  PenLine,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  Undo2,
  Unlink,
  Waypoints,
  X,
} from "lucide-react";
import type { Revision, Space } from "../contracts.ts";
import { missingClosure, peerAxis } from "../spaces.ts";
import type { Drawing, FitOptions, Lang, Preview, Ring, UV } from "../model.ts";
import {
  ENGINE_VERSION,
  suggest,
  hasEdge,
  largestShift,
  updateBaselines,
} from "../geometry/index.ts";
import {
  addPair,
  closeRing,
  deletePair,
  edgeRef,
  insertPair,
  isCurrent,
  movePairTo,
  nudge,
  openRing,
  reposition,
  type Edge,
  type End,
  type Selection,
} from "./editing.ts";
import { accept, commit, discard, pending, recordPreview, redo, undo } from "../core/history.ts";
import { drawingSurfaces, surfaces } from "./projections.ts";
import { FULL, zoom } from "./viewport.ts";
import { labels, PhotoPeek, Tool, type Common } from "./shared.tsx";
import { Panorama } from "./Panorama.tsx";
import { CornerStrip, PreviewPane } from "./Panels.tsx";
import { Inspector } from "./Inspector.tsx";
import {
  Assistance,
  FitReview,
  staleSelection,
  type Constraints,
  type FitProblems,
} from "./Assistance.tsx";
import { Boundary } from "./Boundary.tsx";
import {
  ceiling,
  ceilingLimit,
  heightAt,
  medianHeight,
  topShifts,
  whole,
} from "../geometry/level.ts";
import "./editor.css";

type EditorProps = {
  src: string;
  width: number;
  height: number;
  lang: Lang;
  assist: boolean;
  level?: boolean;
  depth?: string;
  value: Drawing;
  onChange: (value: Drawing) => void;
  readOnly?: boolean;
  readOnlyToolbar?: ReactNode;
  readOnlyFit?: Preview;
  overlay?: Ring;
  space?: Space;
  companionSpace?: Space;
  companion?: Ring;
  axisSource?: Revision;
  onBusy?: (busy: boolean) => void;
};

function canAppend(r: Ring) {
  return !r.closed && !hasEdge(r, r.pairs.length - 1);
}

export function Editor({
  src,
  width,
  height,
  lang,
  assist,
  level,
  depth,
  value,
  onChange,
  readOnly = false,
  readOnlyToolbar,
  readOnlyFit,
  overlay,
  space,
  companionSpace,
  companion,
  axisSource,
  onBusy,
}: EditorProps) {
  const t = labels(lang);
  const { ring } = value;
  const host = useRef<HTMLDivElement>(null);
  const { pairs } = ring;
  const n = pairs.length;
  const room = useMemo(() => drawingSurfaces(ring, space), [ring, space]);
  const [adding, setAdding] = useState(canAppend(ring));
  const [sameX, setSameX] = useState(() => localStorage.getItem("sameX") === "true");
  const [insertion, setInsertion] = useState<Edge>();
  const [upper, setUpper] = useState<UV>();
  const [breakBefore, setBreak] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [picked, setPicked] = useState<(Selection & { edge?: Edge }) | null>(null);
  const [view, setView] = useState(FULL);
  const [field, setField] = useState<UV[]>();
  const [panel, setPanel] = useState(false);
  const [scope, setScope] = useState<Constraints>({});
  const [problems, setProblems] = useState<FitProblems>();
  const [showFit, setShow] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [joint, setJoint] = useState(false);
  const [loupe, setLoupe] = useState<HTMLDivElement | null>(null);
  const busy = dragging || !!upper;
  const add = !readOnly && adding && (!!insertion || canAppend(ring));
  const supportsFit = assist && !readOnly;
  const doorway = space?.kind === "doorway";
  const blocked = missingClosure(ring, space);
  const canFit = supportsFit && !blocked && !busy && !insertion;
  const saved = supportsFit ? pending(value) : undefined;
  const [trial, setTrial] = useState<Preview>();
  const preview = trial && trial.id === saved?.id ? trial : saved;
  const leveling = !!preview?.options.level;
  const appliedId = supportsFit && value.past.at(-1)?.assistId;
  const applied = appliedId ? value.previews.find((p) => p.id === appliedId) : undefined;
  const levelBase = useMemo(
    () => (level && !space && applied && whole(applied) ? applied : undefined),
    [level, space, applied],
  );
  const planFit = readOnly ? readOnlyFit : (preview ?? applied);
  const estimate = useMemo(() => {
    if (!levelBase || preview) return;
    const h = Math.min(ceilingLimit(ring), Math.max(1.001, medianHeight(ring)));
    return { h, shift: topShifts(ring, ceiling(ring, h), height)[0].px };
  }, [levelBase, preview, ring, height]);
  const comparison = readOnly ? overlay : preview?.output;
  // Review can overlay first clicks, a final version or another response as well.
  const overlayFit =
    preview ??
    (comparison === readOnlyFit?.input || comparison === readOnlyFit?.output
      ? readOnlyFit
      : undefined);
  const visible = readOnly && readOnlyToolbar != null ? true : showFit;
  const proposal = useMemo(
    () => (visible && comparison ? surfaces(comparison, overlayFit) : undefined),
    [visible, comparison, overlayFit],
  );
  const otherSide =
    doorway &&
    companionSpace?.kind === "doorway" &&
    companionSpace.groupId === space.groupId &&
    companionSpace.key !== space.key
      ? companionSpace
      : undefined;
  const anchors = useMemo(
    () => (space ? (otherSide ? [space, otherSide] : [space]) : undefined),
    [space, otherSide],
  );
  const peer = useMemo(() => peerAxis(axisSource), [axisSource]);
  const sharing = !!preview?.options.peer && preview.options.peer.revisionId === axisSource?.id;
  const otherRing = sharing ? axisSource?.ring : companion;
  const canJoin = doorway && !!otherRing?.pairs.length && (!companionSpace || !!otherSide);
  const comparing = (!!comparison && !sharing) || !!readOnlyFit;
  const showBoth = canJoin && joint && !comparing;
  const otherRoom = useMemo(
    () => (showBoth ? drawingSurfaces(otherRing, otherSide ?? space) : undefined),
    [showBoth, otherRing, otherSide, space],
  );
  const active = pairs.find((p) => p.id === picked?.id);
  const selection = active && (!picked?.edge || isCurrent(ring, picked.edge)) ? picked : null;
  const status = useRef(onBusy);
  status.current = onBusy;
  useEffect(() => {
    status.current?.(busy);
  }, [busy]);
  useEffect(() => () => status.current?.(false), []);
  function select(s: Selection, center = true) {
    if (busy) return;
    if (leveling) s = { id: s.id, part: "top" };
    setPicked(s.part === "wall" ? { ...s, edge: edgeRef(ring, s.id) } : s);
    setAdding(false);
    setInsertion(undefined);
    setBreak(false);
    const pair = (leveling && showFit ? preview.output.pairs : pairs).find((p) => p.id === s.id);
    if (center && pair && view.zoom > 1) {
      const uv = pair[s.part === "top" ? "top" : "bottom"];
      setView({ ...uv, zoom: view.zoom });
    }
  }
  function edit(next: Ring) {
    if (readOnly || next === ring) return;
    onChange(commit(value, updateBaselines(ring, next)));
    setProblems(undefined);
    setShow(true);
    if (!next.closed) setPanel(false);
  }
  function move(id: string, end: End, p: UV) {
    if (readOnly) return;
    if (leveling) {
      if (end === "top" && showFit) dragCeiling(id, p.v, true);
      return;
    }
    edit(reposition(ring, id, end, p, sameX));
    setPicked({ id, part: end });
  }
  function reorder(id: string, to: number) {
    select(
      { id, part: selection?.id === id && selection.part === "top" ? "top" : "bottom" },
      false,
    );
    edit(movePairTo(ring, id, to));
    host.current?.focus({ preventScroll: true });
  }
  function cancelPair() {
    setUpper(undefined);
    setBreak(false);
    if (insertion) {
      setInsertion(undefined);
      setAdding(false);
    }
  }
  function changeMode(adding: boolean) {
    if (busy) return;
    cancelPair();
    setAdding(adding);
    if (adding) setPanel(false);
  }
  function toggleClosed() {
    if (readOnly || busy) return;
    cancelPair();
    edit(willOpen ? openRing(ring) : closeRing(ring));
    setAdding(willOpen);
  }
  function place(point: UV, target?: Selection) {
    if (!add) {
      if (target) select(target, false);
      else if (!leveling) setPicked(null);
      return;
    }
    if (!upper) {
      if (!insertion && n >= 3 && target?.id === pairs[0].id && target.part !== "wall")
        toggleClosed();
      else setUpper(point);
      return;
    }
    finishPair(upper, point);
  }
  function finishPair(top: UV, bottom: UV | number) {
    if (!add) return;
    const next = insertion
      ? insertPair(ring, insertion, top, bottom)
      : addPair(ring, top, bottom, breakBefore);
    if (next !== ring) {
      const i = insertion ? pairs.findIndex((p) => p.id === insertion.first) + 1 : n;
      const id = next.pairs[i].id;
      edit(
        sameX && typeof bottom !== "number"
          ? reposition(next, id, "bottom", { u: top.u, v: bottom.v })
          : next,
      );
      setPicked({ id, part: "bottom" });
    }
    cancelPair();
  }
  function travel(step: typeof undo) {
    if (readOnly || busy) return;
    const next = step(value);
    if (next === value) return;
    cancelPair();
    setProblems(undefined);
    setPanel(false);
    setShow(true);
    if (!next.ring.pairs.length) setAdding(true);
    if (next.ring.closed) setAdding(false);
    onChange(next);
  }
  function closePanel(action: "accepted" | "dismissed" = "dismissed") {
    // The button loses focus when its panel unmounts. Keep undo in this editor.
    host.current?.focus({ preventScroll: true });
    if (preview)
      onChange(
        action === "accepted" ? accept(value, preview.id, supportsFit) : discard(value, action),
      );
    setProblems(undefined);
    setPanel(false);
    setShow(true);
  }
  function updateCeiling(height: number, commit: boolean) {
    if (!saved?.options.level || !levelBase) return;
    if (!(height > 1 && height <= ceilingLimit(ring))) {
      setTrial(undefined);
      return;
    }
    const options = { level: { from: levelBase.id, height } };
    const next = { ...saved, options, output: ceiling(ring, height) };
    if (commit) onChange({ ...value, previews: value.previews.with(-1, next) });
    else setTrial(next);
  }
  function dragCeiling(id: string, v: number, commit = false) {
    const pair = pairs.find((p) => p.id === id);
    const h = pair && heightAt(pair, v);
    if (h) updateCeiling(h, commit);
    else setTrial(undefined);
  }
  function request(requested: FitOptions) {
    if (requested.level) {
      if (!canFit || !levelBase || levelBase.id !== requested.level.from) return;
      setShow(true);
      if (leveling) updateCeiling(requested.level.height, true);
      else if (!preview) {
        setPicked({ id: active?.id ?? pairs[0].id, part: "top" });
        const result = { ring: ceiling(ring, requested.level.height), angle: levelBase.angle };
        onChange(recordPreview(value, requested, result, ENGINE_VERSION, true));
      }
      return;
    }
    const whole = requested.method === "straighten";
    if (!canFit || (!whole && staleSelection(ring, scope))) return;
    let base = value;
    if (whole) {
      setScope({});
      if (!ring.closed) {
        const closed = closeRing(ring);
        if (!closed.closed) return;
        base = commit(value, updateBaselines(ring, closed));
        changeMode(false);
      }
    }
    const { result, options, singles } = suggest(base.ring, requested);
    if (!result.ok) {
      onChange({ ...discard(base, "invalidated"), blockedFits: (base.blockedFits ?? 0) + 1 });
      setPanel(true);
      setProblems({ issues: result.issues, singles, whole });
      const ids = result.issues[0]?.ids;
      if (ids?.length) select({ id: ids[0], part: ids.length > 1 ? "wall" : "bottom" });
      return;
    }
    setProblems(undefined);
    setShow(true);
    if (options.peer) setJoint(true);
    if (whole) {
      const { id, part } = pairs
        .map((p, i) => ({ id: p.id, ...largestShift(p, result.ring.pairs[i], width) }))
        .reduce((a, b) => (a.px >= b.px ? a : b));
      select({ id, part });
    }
    host.current?.focus({ preventScroll: true });
    onChange(recordPreview(base, options, result, ENGINE_VERSION, supportsFit));
  }
  const panelVisible = supportsFit && !blocked && (panel || !!preview);
  const onKey = (e: KeyboardEvent) => {
    if (readOnly || e.defaultPrevented || e.isComposing || e.altKey) return;
    const target = e.target instanceof Element ? e.target : document.activeElement;
    if (!target || !host.current?.contains(target)) return;
    if (target.closest("input,textarea,select,[contenteditable=true]")) return;
    if (document.querySelector('dialog[open], [aria-modal="true"], .veil.busy')) return;
    const cmd = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (key === "escape" && !dragging) {
      if (upper || insertion || breakBefore) cancelPair();
      else if (panelVisible) closePanel();
      else changeMode(false);
    } else if (busy) return;
    else if (cmd && key === "z") travel(e.shiftKey ? redo : undo);
    else if (cmd && key === "y") travel(redo);
    else if (cmd) return;
    else if (leveling) {
      if (
        !active ||
        !showFit ||
        selection?.part !== "top" ||
        !["ArrowUp", "ArrowDown"].includes(e.key)
      )
        return;
      const top = preview.output.pairs.find((p) => p.id === active.id)!.top;
      dragCeiling(active.id, nudge(top, e.key, e.shiftKey, width, height)!.v, true);
    } else if (key === "a" && canAppend(ring)) changeMode(true);
    else if (key === "v") changeMode(false);
    else if (insertion) return;
    else if (active && selection && selection.part !== "wall" && key === "delete")
      edit(deletePair(ring, active.id));
    else if (active && selection && selection.part !== "wall") {
      const next = nudge(active[selection.part], e.key, e.shiftKey, width, height);
      if (!next) return;
      move(active.id, selection.part, next);
    } else return;
    e.preventDefault();
  };
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const common: Common = {
    src,
    lang,
    room,
    proposal,
    anchors,
    companion: otherRoom,
    selection,
    onSelect: select,
  };
  const willOpen = !canAppend(ring);
  const closeLabel = ring.closed
    ? t("重新打开", "Reopen")
    : willOpen
      ? t("断开首尾", "Break last wall")
      : t("闭合轮廓", "Close outline");
  const fitLabel = t("曼哈顿规整", "Manhattan fit");
  const straightenLabel = ring.closed
    ? t("整圈拉直预览", "Straighten preview")
    : t("闭合并预览整圈", "Close & preview");
  const hasGaps = pairs.some((p, i) => i < n - 1 && p.gapAfter);
  const cancelLabel = t("取消本对", "Cancel pair");
  const insertIndex = insertion ? pairs.findIndex((p) => p.id === insertion.first) + 1 : undefined;
  const number = insertIndex !== undefined ? insertIndex + 1 : n + 1;
  const hint = add
    ? (insertion
        ? t("插入 · ", "Insert · ")
        : breakBefore
          ? t("断开后续画 · ", "New segment · ")
          : "") +
      (upper
        ? t("请点第 " + number + " 角的下端", "Corner " + number + " · floor point")
        : dragging
          ? t("松开定墙脚，Esc 取消", "Release at floor · Esc cancels")
          : t(
              "第 " + number + " 角 · 从墙顶拖到墙脚",
              "Corner " + number + " · drag top to bottom",
            ))
    : readOnly
      ? t("只读查看，可选择墙角或墙面", "Read only · select a corner or wall")
      : dragging
        ? t("松开移动端点，Esc 取消", "Release to move, Esc to cancel")
        : t("选中端点后拖动或用方向键微调", "Drag a point or nudge with arrow keys");
  const source = visible && comparison;
  const fitHint =
    estimate && !panelVisible
      ? t("统一层高预计最大移动 ", "Level ceiling · max shift ") + estimate.shift.toFixed(2) + " px"
      : canFit && !panelVisible
        ? ring.closed
          ? t(
              "整圈拉直预览 · 只调一角请用曼哈顿规整",
              "Preview the whole room, or open Manhattan fit for one corner.",
            )
          : t("Shift 拖动平移 · 闭合后可预览曼哈顿规整", "Shift + drag to pan · Fit after closing.")
        : "";
  return (
    <div
      ref={host}
      tabIndex={-1}
      className={"pe-root" + (expanded ? " pe-expanded" : "")}
      lang={lang}
    >
      <div className="pe-main">
        <div className={readOnly ? "pe-toolbar pe-readonly" : "pe-toolbar"}>
          {!readOnly ? (
            <>
              <Tool
                label={t("连续添加", "Add corners")}
                hint="A"
                active={add}
                disabled={busy || !canAppend(ring)}
                onClick={() => changeMode(true)}
              >
                <PenLine />
                <span>{t("连续添加", "Add")}</span>
                <kbd>A</kbd>
              </Tool>
              <Tool
                label={t("选择", "Select")}
                hint="V"
                active={!add}
                disabled={busy}
                onClick={() => changeMode(false)}
              >
                <MousePointer2 />
                <span>{t("选择", "Select")}</span>
                <kbd>V</kbd>
              </Tool>
              <Tool
                label={t("锁定 X", "Lock X")}
                hint={t("上下点强制同列，移动时横向联动", "Keep both points in the same column")}
                active={sameX}
                disabled={dragging}
                onClick={() => {
                  localStorage.setItem("sameX", String(!sameX));
                  setSameX(!sameX);
                }}
              >
                {sameX ? <CheckSquare /> : <Square />}
                {t("锁定 X", "Lock X")}
              </Tool>
              <i />
              <Tool
                label={t("撤销", "Undo")}
                hint="Ctrl + Z"
                disabled={busy || !value.past.length}
                onClick={() => travel(undo)}
              >
                <Undo2 />
              </Tool>
              <Tool
                label={t("重做", "Redo")}
                hint="Ctrl + Shift + Z"
                disabled={busy || !value.future.length}
                onClick={() => travel(redo)}
              >
                <Redo2 />
              </Tool>
              <i />
              <Tool
                label={t("此处断开", "Break here")}
                active={breakBefore}
                disabled={busy || !n || !canAppend(ring) || !!insertion}
                onClick={() => {
                  setBreak(!breakBefore);
                  setAdding(true);
                }}
              >
                <Scissors />
                <span>{t("此处断开", "Break")}</span>
              </Tool>
              <Tool label={closeLabel} disabled={busy || leveling || n < 3} onClick={toggleClosed}>
                {willOpen ? <Unlink /> : <Waypoints />}
                <span>{closeLabel}</span>
              </Tool>
              <span className="pe-grow" />
              {levelBase && estimate && (
                <Tool
                  label={t("统一层高", "Level ceiling")}
                  kind="pe-primary"
                  disabled={!canFit}
                  onClick={() =>
                    request({
                      level: { from: levelBase.id, height: estimate.h },
                    })
                  }
                >
                  {t("统一层高", "Ceiling")}
                </Tool>
              )}
              {supportsFit && (
                <Tool
                  label={fitLabel}
                  kind="pe-assist-button"
                  active={panelVisible}
                  disabled={!canFit}
                  onClick={() => (panelVisible ? closePanel() : setPanel(true))}
                >
                  <DraftingCompass />
                  <span>{fitLabel}</span>
                </Tool>
              )}
              {supportsFit && !preview && !levelBase && (
                <Tool
                  kind="pe-primary"
                  label={straightenLabel}
                  hint={
                    hasGaps
                      ? t("请先补齐缺口", "Close gaps first")
                      : t("曼哈顿规整 · 采用前不移动原点", "Manhattan fit · review before applying")
                  }
                  disabled={!canFit || n < 3 || hasGaps || breakBefore}
                  onClick={() => request({ method: "straighten" })}
                >
                  {straightenLabel}
                </Tool>
              )}
            </>
          ) : (
            (readOnlyToolbar ?? (
              <>
                <Hand />
                <strong>{t("查看轮廓", "Inspect layout")}</strong>
                <span className="pe-grow" />
                {overlay && (
                  <Tool
                    label={t("显示对照", "Show overlay")}
                    active={showFit}
                    onClick={() => setShow(!showFit)}
                  >
                    {showFit ? <Eye /> : <EyeOff />}
                    {t("显示对照", "Compare")}
                  </Tool>
                )}
              </>
            ))
          )}
        </div>
        {space && (
          <Boundary
            key={[ring.id, ring.closure?.from, ring.closure?.to, ring.closure?.evidence].join("/")}
            lang={lang}
            space={space}
            ring={ring}
            edit={edit}
            busy={busy || !!insertion}
            readOnly={readOnly}
            broken={!ring.closure && value.past.some((s) => !!s.ring.closure)}
            joint={showBoth}
            comparing={comparing}
            shareAxis={
              otherSide && axisSource && supportsFit && !preview
                ? {
                    side: otherSide.key,
                    preview:
                      peer && canFit && ring.closed
                        ? () => request({ method: "straighten", peer })
                        : undefined,
                  }
                : undefined
            }
            toggleJoint={canJoin ? () => setJoint(!joint) : undefined}
          />
        )}
        <Panorama
          {...common}
          field={field}
          view={view}
          setView={setView}
          add={add}
          readOnly={readOnly || (leveling && !showFit)}
          onCeiling={leveling && showFit ? dragCeiling : undefined}
          half={upper}
          sameX={sameX}
          onClickAt={place}
          onStroke={finishPair}
          snap={
            showFit && preview?.options.method === "right"
              ? { id: preview.options.edges![1], apply: () => closePanel("accepted") }
              : undefined
          }
          onMove={move}
          loupe={loupe && { host: loupe, width }}
          onDragging={(busy) => {
            setDragging(busy);
            if (!busy) setTrial(undefined);
          }}
          onSelect={(s) => setPicked(s)}
        />
        <div className="pe-status">
          {source ? (
            <>
              <div className="pe-legend">
                <span>{readOnly ? t("当前", "Current") : t("原稿", "Original")}</span>
                <span>{readOnly ? t("对照", "Overlay") : t("规整建议", "Proposed")}</span>
              </div>
              {(preview || readOnlyFit) && (
                <span className="pe-fit-hint">
                  {(preview ?? readOnlyFit)?.options.level
                    ? readOnly
                      ? t("仅调整墙顶 · 墙脚不变", "Ceiling only · floor fixed")
                      : t(
                          "上下拖动橙色墙顶，整圈跟随 · 墙脚不动",
                          "Drag an orange top vertically · floor fixed",
                        )
                    : preview?.options.method === "right"
                      ? t(
                          "拖近橙色刻度，松手对齐 · Alt 自由 · Esc 取消",
                          "Release near the orange mark to snap · Alt free · Esc cancel",
                        )
                      : preview?.options.method === "straighten"
                        ? t(
                            "橙色虚线为整圈预览，点「采用建议」生效",
                            "Orange is the preview. Apply fit to save it.",
                          )
                        : preview?.options.method && !preview.options.keep
                          ? t(
                              "在「角点位移」中选角，可保留原位重算",
                              "Select a shifted corner to keep it in place.",
                            )
                          : t(
                              "点墙号看偏差，0° 表示平行或垂直",
                              "Select a wall to locate it. 0° means parallel or perpendicular.",
                            )}
                </span>
              )}
            </>
          ) : (
            <>
              <Crosshair className="pe-accent" />
              <span className="pe-hint" role="status">
                {hint}
              </span>
              {fitHint && (
                <span className="pe-fit-hint" title={fitHint}>
                  {fitHint}
                </span>
              )}
            </>
          )}
          {(upper || insertion) && (
            <Tool label={cancelLabel} hint="Esc" onClick={cancelPair}>
              <X />
              {cancelLabel}
              <kbd>Esc</kbd>
            </Tool>
          )}
          <span className="pe-grow" />
          <PhotoPeek t={t} />
          <Tool
            label={t("缩小", "Zoom out")}
            disabled={view.zoom <= 1}
            onClick={() => setView(zoom({ width: 2, height: 1 }, view, 0.8))}
          >
            <Minus />
          </Tool>
          <span className="pe-percent">{Math.round(view.zoom * 100)}%</span>
          <Tool
            label={t("放大", "Zoom in")}
            disabled={view.zoom >= 24}
            onClick={() => setView(zoom({ width: 2, height: 1 }, view, 1.25))}
          >
            <Plus />
          </Tool>
          <Tool label={t("恢复全景", "Fit image")} onClick={() => setView(FULL)}>
            <RotateCcw />
          </Tool>
        </div>
        <CornerStrip
          lang={lang}
          ring={ring}
          selection={selection}
          busy={busy}
          select={select}
          reorder={readOnly || preview || insertion || busy ? undefined : reorder}
          fit={preview ?? applied}
          applied={!!applied && !preview}
          width={width}
        />
      </div>
      <div className="pe-aside">
        <PreviewPane
          {...common}
          lens={{
            field: setField,
            sameX,
            move: readOnly || add || upper || preview ? undefined : move,
            onDragging: setDragging,
            depth,
            viewed:
              readOnly || value.depthViewed
                ? undefined
                : () => onChange({ ...value, depthViewed: true }),
          }}
          setLoupe={setLoupe}
          add={add}
          readOnly={readOnly}
          expanded={expanded}
          setExpanded={setExpanded}
          axis={readOnly ? readOnlyFit?.angle : showFit ? preview?.angle : undefined}
          bearing={planFit?.options.method === "straighten" ? planFit.angle : undefined}
          previewId={preview?.id}
          adopted={!preview && !showBoth ? applied : undefined}
          locked={sameX && !!upper}
        />
        <div className="pe-inspector">
          {readOnly && readOnlyFit ? (
            <FitReview {...common} width={width} height={height} preview={readOnlyFit} />
          ) : panelVisible ? (
            <Assistance
              {...common}
              width={width}
              height={height}
              scope={scope}
              preview={preview}
              problems={problems}
              close={() => closePanel()}
              edit={edit}
              show={showFit}
              toggle={() => setShow(!showFit)}
              request={request}
              change={(next) => {
                if (preview) onChange(discard(value, "invalidated"));
                setProblems(undefined);
                setScope(next);
              }}
              adopt={() => closePanel("accepted")}
            />
          ) : (
            <Inspector
              {...common}
              edit={edit}
              move={move}
              width={width}
              height={height}
              busy={busy || !!insertion}
              assist={supportsFit}
              readOnly={readOnly}
              insert={(edge) => {
                if (busy || !isCurrent(ring, edge)) return;
                setInsertion(edge);
                setBreak(false);
                setAdding(true);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
