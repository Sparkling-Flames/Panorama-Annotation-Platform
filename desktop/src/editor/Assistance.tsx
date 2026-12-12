import { Check, Eye, EyeOff, LockKeyhole, ScanLine, X } from "lucide-react";
import type { FitOptions, Preview, Ring } from "../model.ts";
import { hasEdge, project, type Issue } from "../geometry/index.ts";
import { edgeRef, isCurrent, toggleLock, type Edge } from "./editing.ts";
import { Issues } from "./Inspector.tsx";
import { labels, Tool, type Common } from "./shared.tsx";

export type Constraints = { edges?: Edge[]; axis?: Edge };

function edgeRun(r: Ring, first: string, last: string) {
  const start = r.pairs.findIndex((p) => p.id === first);
  const end = r.pairs.findIndex((p) => p.id === last);
  const n = r.pairs.length;
  return Array.from({ length: ((end - start + n) % n) + 1 }, (_, i) =>
    edgeRef(r, r.pairs[(start + i) % n].id)!,
  );
}

export function staleSelection(r: Ring, scope: Constraints) {
  const edges = scope.edges ?? [];
  if (scope.axis && !isCurrent(r, scope.axis)) return true;
  return edges.some(
    (edge, i) => !isCurrent(r, edge) || (i > 0 && edges[i - 1].second !== edge.first),
  );
}

type AssistanceProps = Common & {
  scope: Constraints;
  problems: Issue[];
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
  const t = labels(lang);
  const { ring } = room;
  const { pairs } = ring;
  const i = pairs.findIndex((p) => p.id === selection?.id);
  const chosen = pairs[i];
  const n = pairs.length;
  const lockWall = selection?.part === "wall";
  const locked = !!chosen?.locked && (!lockWall || !!pairs[(i + 1) % n].locked);
  const edge = (index: number) => index + 1 + "–" + (((index + 1) % n) + 1);
  const options = pairs.map((p, j) => (
    <option key={p.id} value={p.id}>
      {edge(j)}
    </option>
  ));
  const first = scope.edges?.[0].first;
  const last = scope.edges?.at(-1)?.first;
  const stale = staleSelection(ring, scope);
  const local = !!scope.edges;
  const axis = scope.axis;
  const selected = chosen ?? pairs[0];
  const editable = ring.closed && !stale;
  const label = t("查看建议", "Preview fit");
  const moved = preview?.input.pairs.flatMap((p, j) => {
    const a = project(p),
      b = project(preview.output.pairs[j]);
    if (!a || !b) return [];
    const shift = Math.hypot(a.x - b.x, a.z - b.z);
    return shift > 1e-9 ? [{ id: p.id, i: j, shift }] : [];
  });
  const affected = pairs.flatMap((_, j) =>
    moved?.some((q) => q.i === j || q.i === (j + 1) % n) ? [edge(j)] : [],
  );
  const angle = preview ? (preview.angle * 180) / Math.PI : 0;
  const setScope = (range?: Edge[]) => change({ ...scope, edges: range });
  const activeIssues = problems.length ? problems : room.issues;
  return (
    <div className="pe-assist-inner">
      <div className="pe-heading">
        <ScanLine className="pe-indicator" />
        <strong>{t("曼哈顿规整", "Manhattan fit")}</strong>
        <span className="pe-grow" />
        {!preview && (
          <Tool label={t("关闭规整面板", "Close panel")} onClick={close}>
            <X />
          </Tool>
        )}
        {preview && (
          <Tool label={t("显示建议", "Show fit")} active={props.show} onClick={props.toggle}>
            {props.show ? <Eye /> : <EyeOff />}
            {props.show ? t("叠加", "Overlay") : t("原稿", "Original")}
          </Tool>
        )}
      </div>
      {preview ? (
        <div className="pe-review-fit">
          <p className="pe-caption">
            {t("主方向 ", "Axes ")}
            {angle.toFixed(1)}° / {(angle + 90).toFixed(1)}°
          </p>
          <div className="pe-changes">
            <span>
              {t("影响墙段 ", "Affected walls ")}
              {affected.join(" · ")}
            </span>
            <p>{t("移动量（相机高度）", "Movement in camera heights")}</p>
            {moved?.map((m) => (
              <button
                type="button"
                key={m.id}
                onClick={() => onSelect({ id: m.id, part: "bottom" })}
              >
                <b>{m.i + 1}</b> {m.shift.toPrecision(3)}
              </button>
            ))}
          </div>
          <div className="pe-actions">
            <Tool label={t("放弃建议", "Discard")} onClick={close}>
              {t("放弃", "Discard")}
            </Tool>
            <Tool label={t("采用建议", "Apply fit")} kind="pe-primary" onClick={props.adopt}>
              <Check />
              {t("采用建议", "Apply fit")}
            </Tool>
          </div>
        </div>
      ) : (
        <>
          {stale ? (
            <div className="pe-stale">
              <p>
                {t("引用的墙段已变化，请重新选择。", "A referenced wall changed. Select it again.")}
              </p>
              <Tool label={t("重选范围", "Clear selection")} onClick={() => change({})}>
                {t("重选范围", "Clear selection")}
              </Tool>
            </div>
          ) : ring.closed ? (
            <>
              <div className="pe-scope">
                <Tool label={t("整圈", "All walls")} active={!local} onClick={() => setScope()}>
                  {t("整圈", "All")}
                </Tool>
                <Tool
                  label={t("局部", "Range")}
                  active={local}
                  onClick={() => setScope(edgeRun(ring, selected.id, selected.id))}
                >
                  {t("局部", "Range")}
                </Tool>
                {first && last && (
                  <>
                    <select
                      aria-label={t("起始墙", "First wall")}
                      value={first}
                      onChange={(e) => setScope(edgeRun(ring, e.target.value, last))}
                    >
                      {options}
                    </select>
                    <span>→</span>
                    <select
                      aria-label={t("截止墙", "Last wall")}
                      value={last}
                      onChange={(e) => setScope(edgeRun(ring, first, e.target.value))}
                    >
                      {options}
                    </select>
                  </>
                )}
                {!first && (
                  <span className="pe-caption">{t("保留已锁定斜墙", "Skips locked walls")}</span>
                )}
              </div>
              <label className="pe-axis">
                <span>{t("方向基准", "Reference")}</span>
                <select
                  aria-label={t("方向基准", "Reference")}
                  value={axis?.first ?? ""}
                  onChange={(e) => change({ ...scope, axis: edgeRef(ring, e.target.value) })}
                >
                  <option value="">{t("自动估计", "Automatic")}</option>
                  {options}
                </select>
                {chosen && hasEdge(ring, i) && (
                  <Tool
                    active={locked}
                    label={
                      lockWall ? t("锁定选中墙段", "Lock wall") : t("锁定选中转角", "Lock corner")
                    }
                    onClick={() =>
                      props.edit(
                        toggleLock(
                          ring,
                          lockWall ? [chosen.id, pairs[(i + 1) % n].id] : [chosen.id],
                        ),
                      )
                    }
                  >
                    <LockKeyhole />
                    {lockWall ? edge(i) : i + 1}
                  </Tool>
                )}
              </label>
            </>
          ) : null}
          <Issues issues={activeIssues} ring={ring} lang={lang} onSelect={onSelect} />
          <div className="pe-actions">
            <Tool
              label={label}
              kind="pe-primary"
              disabled={!editable || room.issues.length > 0}
              onClick={() => {
                const options: FitOptions = {};
                if (scope.edges) options.edges = scope.edges.map((e) => e.first);
                if (scope.axis) options.axis = scope.axis.first;
                props.request(options);
              }}
            >
              <ScanLine />
              {label}
            </Tool>
          </div>
        </>
      )}
    </div>
  );
}
