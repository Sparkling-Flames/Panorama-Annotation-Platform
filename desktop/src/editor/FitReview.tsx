import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, DraftingCompass, Eye, Layers, LocateFixed } from "lucide-react";
import type { Preview } from "../model.ts";
import { compareFit, degrees } from "./fitComparison.ts";
import { labels, Tool, type Common } from "./shared.tsx";
import "./fit.css";

type Props = Pick<Common, "lang" | "selection" | "onSelect"> & {
  preview: Preview;
  actions?: { show: boolean; toggle: () => void; close: () => void; adopt: () => void };
};

function deviationText(value: number | null) {
  if (value === null) return "—";
  if (value > 1e-7 && value < 0.005) return "<0.01°";
  return value.toFixed(2) + "°";
}

export function FitReview({ lang, selection, onSelect, preview, actions }: Props) {
  const t = labels(lang);
  const { walls, moves } = useMemo(() => compareFit(preview), [preview]);
  const [positions, setPositions] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const axis = walls.find((w) => w.id === preview.options.axis);
  const angle = degrees(preview.angle);
  const count = walls.filter((w) => w.fitted).length;
  const scope = preview.options.edges ? t("局部", "Range") : t("整圈", "All");
  const before = t("原稿", "Before"),
    after = t("建议", "Proposed");
  const showWalls = t("逐墙偏差", "Wall angles");
  const showMoves = t("角点位移", "Corner shifts") + " (" + moves.length + ")";
  useEffect(() => {
    list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [selection, positions]);
  return (
    <div className="pe-fit-review">
      <div className="pe-heading">
        <DraftingCompass className="pe-indicator" />
        <strong>{scope + " · " + count + t(" 段", count === 1 ? " wall" : " walls")}</strong>
        <span className="pe-grow" />
        {actions ? (
          <Tool label={t("显示建议", "Show fit")} active={actions.show} onClick={actions.toggle}>
            {actions.show ? <Eye /> : <Layers />}
            {actions.show ? t("只看原稿", "Original only") : t("叠加建议", "Show proposal")}
          </Tool>
        ) : (
          <span className="pe-caption">{t("规整回看", "Fit history")}</span>
        )}
      </div>
      <div className="pe-fit-reference">
        <span>{axis ? t("基准墙 ", "Reference ") + axis.name : t("自动定轴", "Auto axes")}</span>
        <b>
          {t("主轴 ", "Axes ")}
          {Number(angle.toFixed(2))}° ⊥ {Number((angle + 90).toFixed(2))}°
        </b>
      </div>
      {positions ? (
        <p className="pe-fit-columns">
          {t("角点平面位移 · 以相机高度为单位", "Plan distance in camera heights")}
        </p>
      ) : (
        <div
          className="pe-fit-grid pe-fit-columns"
          title={t(
            "原稿和建议均按本次两条主轴计算最小夹角",
            "Angles use the nearer of the same two axes before and after",
          )}
        >
          <span>
            <LocateFixed />
            {t("墙段", "Wall")}
          </span>
          <span>{t("范围", "Scope")}</span>
          <span>{t("原稿偏差", "Before")}</span>
          <span>→</span>
          <span>{t("建议偏差", "After")}</span>
        </div>
      )}
      <div className="pe-fit-list" ref={list} key={preview.id + positions}>
        {positions
          ? moves.map(({ id, number, shift }) => (
              <button
                key={id}
                type="button"
                aria-pressed={selection?.id === id && selection.part !== "wall"}
                onClick={() => onSelect({ id, part: "bottom" })}
              >
                <b>{t("转角 ", "Corner ") + number}</b>
                <span>{shift.toPrecision(3)}</span>
              </button>
            ))
          : walls.map((wall) => {
              const role = wall.fitted
                ? wall.fixed
                  ? t("锁定参与", "Fit · fixed")
                  : t("参与规整", "Fitted")
                : wall.fixed
                  ? t("已锁定", "Locked")
                  : wall.moved
                    ? t("牵动邻墙", "Affected")
                    : t("选区外", "Outside");
              const from = deviationText(wall.before),
                to = deviationText(wall.after);
              return (
                <button
                  key={wall.id}
                  type="button"
                  className="pe-fit-grid"
                  data-fit={wall.fitted ? "fit" : wall.moved ? "affected" : "fixed"}
                  aria-label={t("定位墙段 ", "Locate wall ") + wall.name}
                  aria-description={role + " · " + before + " " + from + " → " + after + " " + to}
                  aria-pressed={selection?.part === "wall" && selection.id === wall.id}
                  onClick={() => onSelect({ id: wall.id, part: "wall" })}
                >
                  <b>{wall.name}</b>
                  <span>{role}</span>
                  <span>{from}</span>
                  <span>→</span>
                  <span>{to}</span>
                </button>
              );
            })}
        {preview.input.closure && (
          <p>{t("虚拟封口不参与规整，两端固定。", "Closure excluded. Both ends stay fixed.")}</p>
        )}
      </div>
      <div className="pe-fit-foot">
        <button type="button" onClick={() => setPositions(!positions)}>
          {positions ? showWalls : showMoves} <ChevronRight />
        </button>
        <span>
          {actions
            ? t("采用后可按 Ctrl+Z 撤销", "Undo with Ctrl+Z")
            : t("点编号定位", "Select to locate")}
        </span>
      </div>
      {actions && (
        <div className="pe-actions">
          <Tool label={t("放弃建议", "Discard")} onClick={actions.close}>
            {t("放弃建议", "Discard")}
          </Tool>
          <Tool label={t("采用建议", "Apply fit")} kind="pe-primary" onClick={actions.adopt}>
            <Check />
            {t("采用建议", "Apply fit")}
          </Tool>
        </div>
      )}
    </div>
  );
}
