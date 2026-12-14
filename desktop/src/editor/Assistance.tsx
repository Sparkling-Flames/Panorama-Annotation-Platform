import { DraftingCompass, Eye, LockKeyhole, LockKeyholeOpen, X } from "lucide-react";
import type { FitOptions, Preview, Ring } from "../model.ts";
import { hasEdge, isVirtual, type Issue } from "../geometry/index.ts";
import { edgeRef, isCurrent, lockable, toggleLock, type Edge } from "./editing.ts";
import { edgeName } from "./fitComparison.ts";
import { FitReview } from "./FitReview.tsx";
import { Issues } from "./Inspector.tsx";
import { labels, Tool, type Common } from "./shared.tsx";

export { FitReview };
export type Constraints = { edges?: Edge[]; axis?: Edge; all?: true };

export function staleSelection(ring: Ring, scope: Constraints) {
  const usable = (edge: Edge) =>
    isCurrent(ring, edge) &&
    !isVirtual(
      ring,
      ring.pairs.findIndex((p) => p.id === edge.first),
    );
  if (scope.axis && !usable(scope.axis)) return true;
  return (
    scope.edges?.some(
      (edge, i, edges) => !usable(edge) || (i > 0 && edges[i - 1].second !== edge.first),
    ) ?? false
  );
}

export type FitProblems = { issues: Issue[]; singles?: number[]; whole?: boolean };

type AssistanceProps = Common & {
  width: number;
  height: number;
  scope: Constraints;
  problems?: FitProblems;
  change: (scope: Constraints) => void;
  preview?: Preview;
  show: boolean;
  toggle: () => void;
  close: () => void;
  edit: (next: Ring) => void;
  request: (options: FitOptions) => void;
  adopt: () => void;
};

export function Assistance(props: AssistanceProps) {
  const { lang, room, selection, scope, change, preview, problems, close, onSelect } = props;
  if (preview) return <FitReview {...props} preview={preview} actions={props} />;
  const t = labels(lang);
  const { ring } = room;
  const { pairs } = ring;
  const n = pairs.length;
  const i = pairs.findIndex((p) => p.id === selection?.id);
  const chosen = pairs[i];
  const wall = selection?.part === "wall";
  const lockIds = chosen
    ? lockable(ring, wall ? [chosen.id, pairs[(i + 1) % n].id] : [chosen.id])
    : [];
  const locked = lockIds.every((id) => pairs.some((p) => p.id === id && p.locked));
  const stale = staleSelection(ring, scope);
  const local = !!scope.edges;
  const gentle = !scope.all && !local;
  const first = scope.edges?.[0].first;
  const last = scope.edges?.at(-1)?.first;
  const activeIssues =
    problems?.issues ??
    room.issues.filter((issue) => issue.code !== "open" && issue.code !== "count");
  const label = t("查看建议", "Preview fit");

  // A closure cuts the cycle into a single ordered run. A normal room can wrap.
  const cut = pairs.findIndex((_, j) => isVirtual(ring, j));
  const walls = Array.from({ length: n }, (_, k) => (cut + 1 + k) % n).filter(
    (j) => j !== cut && hasEdge(ring, j),
  );
  const start = walls.findIndex((j) => pairs[j].id === first);
  const ends = cut < 0 ? walls : walls.slice(start);
  const options = (indices: number[]) =>
    indices.map((j) => (
      <option key={pairs[j].id} value={pairs[j].id}>
        {edgeName(ring, j)}
      </option>
    ));
  function range(from: string, to: string) {
    const a = walls.findIndex((j) => pairs[j].id === from);
    const b = walls.findIndex((j) => pairs[j].id === to);
    const run =
      a <= b
        ? walls.slice(a, b + 1)
        : cut < 0
          ? [...walls.slice(a), ...walls.slice(0, b + 1)]
          : [walls[a]];
    change({ ...scope, edges: run.map((j) => edgeRef(ring, pairs[j].id)!) });
  }
  function previewCorner(index: number) {
    const p = pairs[index];
    onSelect({ id: p.id, part: "bottom" });
    props.request({ method: "right", edges: [pairs.at(index - 1)!.id, p.id] });
  }
  const selected = walls.includes(i) ? chosen : pairs[walls[0]];
  const editable = ring.closed && !stale && !!walls.length && !room.issues.length;
  return (
    <div className="pe-assist-inner pe-fit-setup">
      <div className="pe-heading">
        <DraftingCompass className="pe-indicator" />
        <strong>{t("曼哈顿规整", "Manhattan fit")}</strong>
        <span className="pe-grow" />
        <Tool label={t("关闭规整面板", "Close panel")} onClick={close}>
          <X />
        </Tool>
      </div>
      <div className="pe-fit-options">
        {problems?.whole && (
          <strong>{t("整圈未调整，已保留原点", "No full-room fit. Points unchanged.")}</strong>
        )}
        <Issues issues={activeIssues} ring={ring} lang={lang} onSelect={onSelect} />
        {!!problems?.singles?.length && (
          <div className="pe-scope">
            <span>{t("可单独预览", "Preview one corner")}</span>
            {problems.singles.map((j) => (
              <Tool
                key={pairs[j].id}
                label={t("预览单角 ", "Preview corner ") + (j + 1)}
                onClick={() => previewCorner(j)}
              >
                {t("角 ", "#") + (j + 1)}
              </Tool>
            ))}
          </div>
        )}
        {stale ? (
          <div className="pe-stale">
            <p>
              {t("引用的墙段已变化，请重新选择。", "A referenced wall changed. Select it again.")}
            </p>
            <Tool label={t("重选范围", "Clear selection")} onClick={() => change({})}>
              {t("重选范围", "Clear selection")}
            </Tool>
          </div>
        ) : !ring.closed ? (
          <p>
            {t(
              "先画完上下点并闭合轮廓，再选择墙段和方向基准。",
              "Finish the point pairs and close the outline to choose walls and a reference.",
            )}
          </p>
        ) : (
          <>
            {!activeIssues.length && (
              <p>
                {t(
                  gentle
                    ? "保护接近直角的点。整圈不合适时，选两面相邻墙，兼顾平行或垂直的改善程度和移动量。"
                    : "只调指定范围，同样限制位移。超限时可缩小范围，或保留原稿。",
                  gentle
                    ? "Small shifts first. Try two walls if a full fit moves too far. Select a corner to refine it alone."
                    : "The same motion limits apply. If a fit is blocked, reduce the range or keep the original.",
                )}
              </p>
            )}
            <div className="pe-scope">
              <span>{t("范围", "Scope")}</span>
              <Tool
                label={t("小幅优先", "Small shifts")}
                active={gentle}
                onClick={() => change({ axis: scope.axis })}
              >
                {t("小幅优先", "Small shifts")}
              </Tool>
              <Tool
                label={t("整圈", "All walls")}
                active={!!scope.all && !local}
                onClick={() => change({ axis: scope.axis, all: true })}
              >
                {t("小幅整圈", "All · small shifts")}
              </Tool>
              <Tool
                label={t("局部", "Range")}
                active={local}
                disabled={!selected}
                onClick={() => range(selected.id, selected.id)}
              >
                {t("局部", "Range")}
              </Tool>
              {first && last ? (
                <>
                  <select
                    aria-label={t("起始墙", "First wall")}
                    value={first}
                    onChange={(e) => {
                      range(e.target.value, last);
                      onSelect({ id: e.target.value, part: "wall" });
                    }}
                  >
                    {options(walls)}
                  </select>
                  <span>→</span>
                  <select
                    aria-label={t("截止墙", "Last wall")}
                    value={last}
                    onChange={(e) => {
                      range(first, e.target.value);
                      onSelect({ id: e.target.value, part: "wall" });
                    }}
                  >
                    {options(ends)}
                  </select>
                </>
              ) : null}
            </div>
            <div className="pe-axis">
              <span>{t("方向基准", "Reference")}</span>
              <select
                aria-label={t("方向基准", "Reference")}
                value={scope.axis?.first ?? ""}
                onChange={(e) => change({ ...scope, axis: edgeRef(ring, e.target.value) })}
              >
                <option value="">{t("自动估计", "Automatic")}</option>
                {options(walls)}
              </select>
              {wall && walls.includes(i) && scope.axis?.first !== chosen.id && (
                <Tool
                  kind="pe-fit-use-wall"
                  label={t(
                    "以墙段 " + edgeName(ring, i) + " 为基准",
                    "Use wall " + edgeName(ring, i) + " as reference",
                  )}
                  onClick={() => change({ ...scope, axis: edgeRef(ring, chosen.id) })}
                >
                  {t("用 " + edgeName(ring, i) + " 定轴", "Use " + edgeName(ring, i))}
                </Tool>
              )}
            </div>
            <div className="pe-fit-lock">
              <span>{t("点墙并锁定可保留斜墙", "Lock sloped walls")}</span>
              {!!lockIds.length && (
                <Tool
                  label={wall ? t("锁定选中墙段", "Lock wall") : t("锁定选中转角", "Lock corner")}
                  active={locked}
                  onClick={() => props.edit(toggleLock(ring, lockIds))}
                >
                  {locked ? <LockKeyholeOpen /> : <LockKeyhole />}
                  {(locked ? t("解锁", "Unlock ") : t("锁定", "Lock ")) +
                    (wall ? t("墙 ", "wall ") + edgeName(ring, i) : t("角 ", "corner ") + (i + 1))}
                </Tool>
              )}
            </div>
            {cut >= 0 && (
              <p>
                {t("封口 ", "Closure ") +
                  edgeName(ring, cut) +
                  t(" 不参与规整，两端固定。", " excluded. Both ends stay fixed.")}
              </p>
            )}
          </>
        )}
      </div>
      <div className="pe-actions">
        {!problems?.singles?.length &&
          chosen &&
          !wall &&
          !locked &&
          walls.includes(i) &&
          walls.includes((i + n - 1) % n) && (
            <Tool
              label={t("只调这一角", "Only this corner")}
              disabled={!editable}
              hint={t("锁住邻角，沿当前方位找直角", "Keep the neighbours and the camera bearing")}
              onClick={() => previewCorner(i)}
            >
              {t("只调角 ", "Only #") + (i + 1)}
            </Tool>
          )}
        <Tool
          label={label}
          kind="pe-primary"
          disabled={!editable}
          onClick={() => {
            const options: FitOptions = { method: gentle ? "gentle" : "range" };
            if (scope.edges) options.edges = scope.edges.map((e) => e.first);
            if (scope.axis) options.axis = scope.axis.first;
            props.request(options);
          }}
        >
          <Eye />
          {label}
        </Tool>
      </div>
    </div>
  );
}
