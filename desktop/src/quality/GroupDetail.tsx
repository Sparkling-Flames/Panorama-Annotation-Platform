import { ArrowUpRight, Layers } from "lucide-react";
import { algorithm } from "../consensus/index.ts";
import type { Lang } from "../model.ts";
import type { Text } from "../ui/common.tsx";
import { thumbnail } from "../ui/bridge.ts";
import { elapsed, toolHistory } from "../review/labels.ts";
import type { QualityGroup } from "./report.ts";

export const percent = (n?: number) => (n === undefined ? "—" : (100 * n).toFixed(1) + "%");

type Props = {
  group: QualityGroup;
  name: string;
  highlight: string;
  open: (recordId?: string) => void;
  study: () => void;
  t: Text;
  lang: Lang;
};

export function GroupDetail({ group: g, name, highlight, open, study, t, lang }: Props) {
  const n = g.people.length;
  const people = highlight
    ? g.people.toSorted(
        (a, b) => Number(b.participantId === highlight) - Number(a.participantId === highlight),
      )
    : g.people;
  const paired = g.people.filter((p) => p.iou !== undefined).length;
  const notes = [
    g.issue?.[lang],
    g.changed &&
      t(
        `移除一人后，${g.changed}/${n} 次成环状态或角数改变`,
        `Ring status or count changed in ${g.changed}/${n} omissions`,
      ),
    g.split && t(`${g.split} 段有人多画了中间角`, `${g.split} spans with intervening corners`),
    g.ambiguous && t(`${g.ambiguous} 个角组匹配有歧义`, `${g.ambiguous} ambiguous clusters`),
  ].filter(Boolean);
  return (
    <aside className="qr-details">
      <button
        className="qr-open"
        onClick={() => open()}
        aria-label={t("按图对照", "Compare layouts")}
      >
        <img src={thumbnail(g.assetId)} alt="" />
        <span className="clip">{name}</span>
        <Layers size={15} />
        {t("按图对照", "Compare")}
      </button>
      <div className="qr-caption">
        <b className="clip" title={g.target}>
          {g.target}
        </b>
        <small>
          {t("回件 ", "Returns ")}
          {g.returned}/{g.assigned} · {t("独立首稿 ", "Eligible ")}
          {n}
        </small>
      </div>
      {!!notes.length && <div className="qr-note">{notes.join(" · ")}</div>}
      {!!g.corners && (!!g.weak || !!g.split) && (
        <button className="link" onClick={study}>
          {t("查看争议墙段", "Inspect disputed walls")}
          {g.weak > 0 &&
            t(
              ` · ${g.weak} 段直连不足一半，其中 ${g.unlinked} 段无人直连`,
              ` · ${g.weak} under half, ${g.unlinked} with none`,
            )}
          <ArrowUpRight size={14} />
        </button>
      )}
      <div className="qr-caption">
        <b>{t("与其余人对照", "Compared with peers")}</b>
        <small>
          {t("可比 ", "Comparable ")}
          {paired}/{n}
        </small>
      </div>
      {n ? (
        <>
          <div className="qr-record qr-label">
            <span>{t("人员", "Person")}</span>
            <span>{t("本人 / 同伴角数", "Corners / peers")}</span>
            <span>{t("底面 IoU", "Floor IoU")}</span>
            <span>{t("用时", "Time")}</span>
          </div>
          <div className="qr-scroll">
            {people.map((p) => {
              const { participantId: id } = p;
              const overlap =
                p.unavailable === "few"
                  ? t("人数不足", "Too few")
                  : p.unavailable === "no-ring"
                    ? t("无闭环", "No ring")
                    : p.unavailable
                      ? t("未算出", "No area")
                      : percent(p.iou);
              const tool = g.method === "tools" ? toolHistory(p, t) : "";
              return (
                <button
                  key={p.recordId}
                  className="qr-record"
                  data-focus={highlight === id}
                  aria-label={t(`对照 ${id} 的首稿`, `Inspect ${id}'s first submission`)}
                  title={
                    id +
                    " · " +
                    p.recordId +
                    (p.changed ? t(" · 排除后结构变化", " · Ring changed") : "")
                  }
                  onClick={() => open(p.recordId)}
                >
                  <span className="clip">
                    {id}
                    {tool && (
                      <small className="clip" title={tool}>
                        {tool}
                      </small>
                    )}
                  </span>
                  <span className={p.changed ? "qr-change" : ""}>
                    {p.corners} / {p.peerCorners ?? "—"}
                    {p.changed && " *"}
                  </span>
                  <strong>{overlap}</strong>
                  <span>{elapsed(p.activeMs)}</span>
                  <ArrowUpRight size={14} />
                </button>
              );
            })}
          </div>
          <p>
            {t(
              `点击首稿查看对照。* 表示排除该人后，闭环状态或角数变化。少于 ${algorithm.minimumPeople} 名同伴不计算 IoU。`,
              `Open a submission to compare. * Ring status or count changed. IoU requires at least ${algorithm.minimumPeople} peers.`,
            )}
          </p>
        </>
      ) : (
        <p>
          {t(
            "没有符合条件的独立首稿。可进入按图对照查看原答及排除依据。",
            "No eligible submissions. Open comparison to inspect returns and eligibility.",
          )}
        </p>
      )}
    </aside>
  );
}
