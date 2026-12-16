import { useState } from "react";
import { Bookmark, Check, Undo2 } from "lucide-react";
import { wall, type Adjustment, type Comparison } from "../consensus/index.ts";
import type { Lang } from "../model.ts";
import type { Text } from "../ui/common.tsx";
import { GeometryCheck } from "./GeometryCheck.tsx";

type Props = {
  c: Comparison;
  disputes: Comparison["walls"];
  width: number;
  t: Text;
  lang: Lang;
  person: string;
  selection: string[];
  pins: [string, string][];
  pick: (ids: string[], member?: string) => void;
  show: (person: string) => void;
  edit?: (change?: Adjustment) => void;
  pin?: (pairs: [string, string][]) => void;
};

export function Segment({
  c,
  disputes,
  width,
  t,
  lang,
  person,
  selection,
  pins,
  pick,
  show,
  edit,
  pin,
}: Props) {
  const [a, b] = selection;
  const label = (id: string) => "C" + (1 + c.groups.findIndex((g) => g.id === id));
  const left = c.groups.find((g) => g.id === a);
  const link = left && b && b !== a ? wall(c, a, b) : undefined;
  const [filter, match] = useState<{
    a: string;
    b: string;
    key: "aSupport" | "bSupport" | "both" | "direct";
  }>();
  const which = filter && filter.a === a && filter.b === b ? filter.key : undefined;
  const counts = {
    aSupport: t("A 支持", "At A"),
    bSupport: t("B 支持", "At B"),
    both: t("同现", "Both"),
    direct: t("实体直连", "Direct"),
  };
  const eligible = which ? new Set(link?.[which]) : null;
  const selected = disputes.findIndex((w) => (w.a === a && w.b === b) || (w.b === a && w.a === b));
  const pinned = pins.some((pair) => pair.includes(a) && pair.includes(b));
  const kind = {
    direct: t("实体直连", "Direct"),
    virtual: t("虚拟封口", "Closure"),
    intervening: t("另有转角", "Extra turn"),
    "only-a": t("只有 A", "Only A"),
    "only-b": t("只有 B", "Only B"),
    neither: t("两端均无", "Neither"),
  };
  return (
    <aside className="ev-detail">
      {!person && c.ring && (
        <GeometryCheck
          c={c}
          width={width}
          t={t}
          pick={(ids, member) => {
            match(undefined);
            pick(ids, member);
          }}
        />
      )}
      <div className="ev-line">
        <h3>{t("墙段证据", "Wall evidence")}</h3>
        {edit && !!c.adjustments?.length && (
          <button className="link" onClick={() => edit()}>
            <Undo2 />
            {t("撤销调整", "Undo")}
          </button>
        )}
      </div>
      {c.issues.map((issue, i) => (
        <div key={i} className="ev-warning">
          {issue[lang]}
        </div>
      ))}
      {c.groups.length > 0 && (
        <>
          {!!disputes.length && (
            <label className="ev-disputes">
              {t("争议实体墙", "Disputed walls")} · {disputes.length}
              <select
                className="field"
                aria-label={t("定位争议墙段", "Locate disputed wall")}
                value={selected}
                onChange={(e) => {
                  const w = disputes[Number(e.target.value)];
                  match(undefined);
                  show("");
                  pick([w.a, w.b]);
                }}
              >
                <option disabled value={-1}>
                  {t("选择墙段", "Choose a wall")}
                </option>
                {disputes.map((w, i) => (
                  <option key={w.a} value={i}>
                    {label(w.a)}–{label(w.b)} ·{" "}
                    {w.direct.length
                      ? t(`直连 ${w.direct.length}/${c.N}`, `Direct ${w.direct.length}/${c.N}`)
                      : t("无人直连", "No direct votes")}
                    {" · "}
                    {t("中间有角 ", "Extra turn ")}
                    {w.people.filter((p) => p.kind === "intervening").length}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="ev-endpoints">
            {["A", "B"].map((slot, i) => (
              <label key={slot}>
                {slot}
                <select
                  className="field"
                  aria-label={t("端点 ", "Endpoint ") + slot}
                  value={selection[i] ?? ""}
                  disabled={i === 1 && !a}
                  onChange={(e) =>
                    pick(
                      i
                        ? [a, e.target.value]
                        : [e.target.value, ...(b && b !== e.target.value ? [b] : [])],
                    )
                  }
                >
                  <option value="" disabled>
                    {t("选角", "Corner")}
                  </option>
                  {c.groups.map((g, j) => (
                    <option key={g.id} value={g.id} disabled={i === 1 && g.id === a}>
                      C{j + 1} · {g.members.length}/{c.N}
                      {!g.selected ? t(" 落选", " out") : ""}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {link ? (
            <>
              <div className="ev-counts">
                {(Object.keys(counts) as (keyof typeof counts)[]).map((key) => (
                  <button
                    key={key}
                    title={link[key].join(", ") || "0"}
                    disabled={!link[key].length}
                    aria-pressed={key === which}
                    onClick={() => match(key === which ? undefined : { a, b, key })}
                  >
                    <b>
                      {link[key].length}
                      <small>/{c.N}</small>
                    </b>
                    {counts[key]}
                  </button>
                ))}
              </div>
              <div className="ev-line">
                {which ? (
                  <button className="link" onClick={() => match(undefined)}>
                    {t("显示全部", "Show all")} · {counts[which]}
                  </button>
                ) : (
                  <b>{t("原答中的连接", "Original links")}</b>
                )}
                {pin && (
                  <button
                    className="link"
                    onClick={() =>
                      pin(
                        pinned
                          ? pins.filter((p) => !(p.includes(a) && p.includes(b)))
                          : [...pins, [a, b]],
                      )
                    }
                  >
                    {pinned ? <Check /> : <Bookmark />}
                    {pinned ? t("已标记", "Marked") : t("标记此段", "Mark")}
                  </button>
                )}
              </div>
              <div className="ev-votes">
                {link.people
                  .filter((p) => !eligible || eligible.has(p.participantId))
                  .map((p) => (
                    <button
                      key={p.participantId}
                      data-kind={p.kind}
                      aria-pressed={person === p.participantId}
                      onClick={() => show(person === p.participantId ? "" : p.participantId)}
                    >
                      <b className="clip">{p.participantId}</b>
                      <span>
                        {p.ambiguous ? t("对应待核 · ", "Check · ") : ""}
                        {kind[p.kind]}
                      </span>
                    </button>
                  ))}
              </div>
              {link.virtual.length > 0 && (
                <p className="hint">
                  {t("虚拟封口不计入实体墙。", "Closures are excluded from direct walls.")}
                </p>
              )}
            </>
          ) : (
            <p className="hint">
              {t(
                "在图上再选一个角，检查两端是否有人直接相连。",
                "Choose a second corner to inspect the original connections.",
              )}
            </p>
          )}
          {!!pins.length && (
            <div className="ev-pins">
              {pins.map(([x, y]) => (
                <button className="btn small" key={x + "-" + y} onClick={() => pick([x, y])}>
                  {label(x)}–{label(y)}
                </button>
              ))}
            </div>
          )}
          <div className="ev-line">
            <b>{t("角组与初始点位", "Corners and initial points")}</b>
            <span className="hint">
              {t("落选", "Below half")} {c.groups.filter((g) => !g.selected).length}
            </span>
          </div>
          <div className="ev-corners">
            {c.groups.map((g, i) => (
              <button
                key={g.id}
                className={g.selected ? "" : "minority"}
                aria-pressed={a === g.id}
                onClick={() => pick([g.id])}
                title={t("作为端点 A", "Set endpoint A")}
              >
                C{i + 1} <b>{g.members.length}</b>
                {g.ambiguous ? " ?" : ""}
              </button>
            ))}
          </div>
          {left && (
            <>
              <p className="hint">
                {label(a)} · {left.selected ? t("入选", "Selected") : t("落选", "Below half")} ·{" "}
                {left.members.length}/{c.N}
                {left.ambiguous && t(" · 有并列对应，请核实", " · Tied match")}
              </p>
              {left.members.map((m) => (
                <div key={m.recordId} className="ev-member">
                  <button className="link clip" onClick={() => show(m.participantId)}>
                    {m.participantId} · #{m.index + 1} ·{" "}
                    {m.pair.stroke ? t("拖画", "Drag") : t("分点", "Two clicks")}
                  </button>
                  {edit && (
                    <select
                      aria-label={t("调整对应 ", "Reassign ") + m.participantId}
                      value=""
                      onChange={(e) =>
                        edit({
                          recordId: m.recordId,
                          pairId: m.pair.id,
                          to: e.target.value === "split" ? null : e.target.value,
                        })
                      }
                    >
                      <option value="" disabled>
                        {t("调整对应", "Reassign")}
                      </option>
                      {left.members.length > 1 && (
                        <option value="split">{t("拆为独立角", "Split off")}</option>
                      )}
                      {c.groups.map(
                        (g, i) =>
                          g.id !== a &&
                          !g.members.some((n) => n.recordId === m.recordId) && (
                            <option key={g.id} value={g.id}>
                              {t("移入 C", "Move to C")}
                              {i + 1}
                            </option>
                          ),
                      )}
                    </select>
                  )}
                  <small>
                    {(["top", "bottom"] as const)
                      .map((s) => {
                        const { u, v } = m.pair[s].original;
                        return (
                          (s === "top" ? t("上 ", "Top ") : t("下 ", "Bottom ")) +
                          u.toFixed(4) +
                          ", " +
                          v.toFixed(4)
                        );
                      })
                      .join(" · ")}
                  </small>
                </div>
              ))}
            </>
          )}
        </>
      )}
      {!c.groups.length && (
        <p className="hint">
          {t(
            "从人员列表打开首稿，逐一检查初始点位与最终点位。",
            "Open a person's first submission to compare initial and final points.",
          )}
        </p>
      )}
    </aside>
  );
}
