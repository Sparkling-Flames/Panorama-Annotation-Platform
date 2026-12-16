import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, FileDown, ScanSearch, X } from "lucide-react";
import type { Row } from "../contracts.ts";
import { algorithm } from "../consensus/index.ts";
import type { Lang } from "../model.ts";
import type { Project } from "../project/model.ts";
import type { Text } from "../ui/common.tsx";
import { request } from "../ui/bridge.ts";
import { elapsed, methodOptions } from "../review/labels.ts";
import { ImageCompare } from "../evidence/ImageCompare.tsx";
import { GroupDetail, percent } from "./GroupDetail.tsx";
import { summarizePeople, type QualityGroup } from "./report.ts";
import type { qualityStep } from "./scan.ts";
import "./quality.css";

type Props = {
  project: Project;
  rows: Row[];
  t: Text;
  lang: Lang;
  study: (taskId: string) => void;
  inspect: (row: Row, record: string) => void;
  download: () => void;
};

type Progress = ReturnType<typeof qualityStep>;
function useQuality(project: Project) {
  const [state, set] = useState<{ project: Project; page?: Progress; error?: string }>();
  useEffect(() => {
    let active = true;
    async function read() {
      while (active) {
        const page = await request<Progress>("qualityStep");
        if (active) set({ project, page });
        if (page.groups) break;
      }
    }
    read().catch((e) => {
      if (active) set({ project, error: e.message });
    });
    return () => {
      active = false;
    };
  }, [project]);
  return state?.project === project ? state : undefined;
}

const signals = {
  unlinked: (g: QualityGroup) => g.unlinked > 0,
  weak: (g: QualityGroup) => g.weak > 0,
  changed: (g: QualityGroup) => g.changed > 0,
  different: (g: QualityGroup) => g.counts.length > 1,
  split: (g: QualityGroup) => g.split > 0,
  ambiguous: (g: QualityGroup) => g.ambiguous > 0,
  failed: (g: QualityGroup) => g.people.length >= algorithm.minimumPeople && !g.corners,
  small: (g: QualityGroup) => g.people.length < algorithm.minimumPeople,
};
type Signal = keyof typeof signals;
const empty: QualityGroup[] = [];

export function QualityPanel({ project, rows, t, lang, inspect, study, download }: Props) {
  const state = useQuality(project);
  const page = state?.page;
  const groups = page?.groups ?? empty;
  const [byPerson, setByPerson] = useState(false);
  const [method, setMethod] = useState("");
  const [purpose, setPurpose] = useState("");
  const [signal, setSignal] = useState<Signal | "">("");
  const [query, search] = useState("");
  const [person, focus] = useState("");
  const [selected, choose] = useState("");
  const [overlay, view] = useState<{ group: QualityGroup; recordId?: string }>();
  const assets = useMemo(() => new Map(project.assets.map((a) => [a.id, a])), [project]);
  const label = methodOptions(t);
  const purposeName = (x: string) => (x === "trial" ? t("试标", "Trial") : t("正式", "Formal"));
  const options: Record<Signal, string> = {
    unlinked: t("有墙段无人直连", "No direct support"),
    weak: t("直连不足全组一半", "Under half direct support"),
    changed: t("移除一人有变化", "Sensitive to one omission"),
    different: t("个人角数不同", "Corner counts differ"),
    split: t("墙段有中间角", "Intervening corners"),
    ambiguous: t("匹配有歧义", "Ambiguous matches"),
    failed: t("够人数但未成环", "Failed consensus"),
    small: t("不足三人", "Below three"),
  };
  const name = (g: QualityGroup) => assets.get(g.assetId)!.name;
  const matches = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const scope = groups.filter(
    (g) => (!method || g.method === method) && (!purpose || g.purpose === purpose),
  );
  const visible = scope.filter(
    (g) =>
      (!signal || signals[signal](g)) &&
      (!person || g.people.some((p) => p.participantId === person)) &&
      matches([name(g), g.assetId, g.target, g.taskId].join(" ")),
  );
  const persons = byPerson ? summarizePeople(scope).filter((p) => matches(p.participantId)) : [];
  const current = visible.find((g) => g.taskId === selected) ?? visible[0];
  const index = overlay ? visible.findIndex((g) => g.taskId === overlay.group.taskId) : -1;
  const count = byPerson ? persons.length : visible.length;
  const records = byPerson
    ? []
    : visible.flatMap((g) => g.people).filter((p) => !person || p.participantId === person);
  const comparable = records.filter((p) => p.iou !== undefined).length;
  const show = (mode: boolean) => {
    setByPerson(mode);
    search("");
    focus("");
    setSignal("");
  };

  return (
    <section className="qr">
      <div className="qr-heading">
        <h2>{t("质量复核", "Quality review")}</h2>
        <span>
          {t(
            "对照同一任务的独立首稿。与同伴一致不代表正确。",
            "Agreement with independent peers does not establish correctness.",
          )}
        </span>
        <button className="btn" disabled={!groups.length} onClick={download}>
          <FileDown />
          {t("导出全项目报告", "Export full report")}
        </button>
      </div>
      {!page?.groups ? (
        <div className="qr-loading" role="status">
          <ScanSearch size={32} />
          {state?.error ??
            t("正在依次移除一人，重算同伴共识…", "Recomputing consensus without each participant…")}
          {page && (
            <>
              <progress value={page.done} max={page.total} />
              {page.done} / {page.total}
            </>
          )}
        </div>
      ) : (
        <>
          <div className="qr-filters">
            <div className="qr-tabs">
              <button aria-pressed={!byPerson} onClick={() => show(false)}>
                {t("按图片", "By image")}
              </button>
              <button aria-pressed={byPerson} onClick={() => show(true)}>
                {t("按人员", "By person")}
              </button>
            </div>
            <input
              type="search"
              aria-label={t("搜索复核记录", "Search quality")}
              className="field"
              placeholder={
                byPerson
                  ? t("人员代号", "Participant ID")
                  : t("图片、目标或任务编号", "Image, target or task ID")
              }
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <select
              className="field"
              aria-label={t("标注方式", "Method")}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              <option value="">{t("全部方式", "All methods")}</option>
              {Object.entries(label).map(([id, text]) => (
                <option key={id} value={id}>
                  {text}
                </option>
              ))}
            </select>
            <select
              className="field"
              aria-label={t("任务用途", "Purpose")}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
            >
              <option value="">{t("全部用途", "All purposes")}</option>
              {["formal", "trial"].map((key) => (
                <option value={key} key={key}>
                  {purposeName(key)}
                </option>
              ))}
            </select>
            {!byPerson && (
              <select
                className="field"
                aria-label={t("复核线索", "Review signal")}
                value={signal}
                onChange={(e) => setSignal(e.target.value as Signal | "")}
              >
                <option value="">{t("全部任务", "All tasks")}</option>
                {Object.entries(options).map(([key, text]) => (
                  <option value={key} key={key}>
                    {text}
                  </option>
                ))}
              </select>
            )}
            {person && (
              <button
                className="btn small"
                aria-label={t("清除人员筛选", "Clear person")}
                onClick={() => focus("")}
              >
                {person}
                <X />
              </button>
            )}
          </div>
          <div className="qr-meta">
            <b>
              {count}
              {t(byPerson ? " 个分组" : " 个任务组", byPerson ? " strata" : " task groups")}
            </b>
            {byPerson
              ? t(
                  "按人员、标注方式和用途分列。中位数仅用可比记录，点击查看涉及的图片。",
                  "Separate methods and purposes. Medians use available records. Select a row for images.",
                )
              : t(
                  `独立首稿 ${records.length} 份，其中 ${comparable} 份可与同伴对照。同图不同目标分开统计。`,
                  `${comparable} of ${records.length} first submissions comparable. Targets counted separately.`,
                )}
          </div>
          {!count ? (
            <div className="qr-loading">{t("没有符合条件的记录", "No matching records")}</div>
          ) : byPerson ? (
            <div className="qr-list">
              <div className="qr-person qr-label">
                <span>{t("人员", "Person")}</span>
                <span>{t("标注方式 · 用途", "Method · Purpose")}</span>
                <span>{t("可比 / 首稿", "Scored / eligible")}</span>
                <span>{t("底面 IoU 中位数", "Median floor IoU")}</span>
                <span>{t("用时中位数 · 份数", "Median time · n")}</span>
                <span>{t("预览 / 采用过", "Seen / accepted")}</span>
              </div>
              {persons.map((p) => (
                <button
                  className="qr-person"
                  key={[p.method, p.purpose, p.participantId].join("/")}
                  aria-label={t(
                    `查看 ${p.participantId} 的任务`,
                    `View tasks for ${p.participantId}`,
                  )}
                  onClick={() => {
                    show(false);
                    focus(p.participantId);
                    setMethod(p.method);
                    setPurpose(p.purpose);
                    choose("");
                  }}
                >
                  <b className="clip">{p.participantId}</b>
                  <span>
                    {label[p.method]} · {purposeName(p.purpose)}
                  </span>
                  <span>
                    {p.comparable} / {p.eligible}
                  </span>
                  <strong>{percent(p.medianIoU)}</strong>
                  <span>
                    {elapsed(p.medianMs)} · {p.timed}
                  </span>
                  <span>{p.method === "tools" ? p.shown + " / " + p.accepted : "—"}</span>
                  <ArrowUpRight size={15} />
                </button>
              ))}
            </div>
          ) : (
            <div className="qr-grid">
              <div className="qr-list">
                <div className="qr-task qr-label">
                  <span>{t("图片与目标", "Image and target")}</span>
                  <span>{t("独立首稿", "Eligible")}</span>
                  <span>{t("角数 × 人数", "Corners × n")}</span>
                  <span>{t("全组共识", "Group")}</span>
                  <span>{t("移除后变化", "Changed")}</span>
                </div>
                {visible.map((g) => (
                  <button
                    key={g.taskId}
                    className="qr-task"
                    aria-pressed={current === g}
                    onClick={() => choose(g.taskId)}
                  >
                    <span>
                      <b className="clip" title={name(g)}>
                        {name(g)}
                      </b>
                      <small className="clip" title={g.target + " · " + g.taskId}>
                        {label[g.method]} · {purposeName(g.purpose)} · {g.target}
                      </small>
                    </span>
                    <span>{g.people.length}</span>
                    <span>{g.counts.map((c) => c.corners + "×" + c.people).join(" ") || "—"}</span>
                    <span>
                      {g.corners
                        ? g.corners + t(" 角", " corners")
                        : signals.small(g)
                          ? t("人数不足", "Too few")
                          : t("未成环", "No ring")}
                    </span>
                    <span className={g.changed ? "qr-change" : ""}>
                      {g.people.length <= algorithm.minimumPeople
                        ? "—"
                        : g.changed + " / " + g.people.length}
                    </span>
                  </button>
                ))}
              </div>
              <GroupDetail
                key={current.taskId}
                study={() => study(current.taskId)}
                group={current}
                name={name(current)}
                highlight={person}
                open={(recordId) => view({ group: current, recordId })}
                t={t}
                lang={lang}
              />
            </div>
          )}
        </>
      )}
      {overlay && (
        <ImageCompare
          key={overlay.group.taskId}
          asset={assets.get(overlay.group.assetId)!}
          initial={{ taskId: overlay.group.taskId, recordId: overlay.recordId }}
          rows={rows}
          gt={project.groundTruth?.[overlay.group.assetId]}
          reviews={project.reviews}
          t={t}
          lang={lang}
          index={Math.max(index, 0)}
          count={index < 0 ? 1 : visible.length}
          navigate={(i) => {
            if (i === undefined) return view(undefined);
            const group = visible[i];
            choose(group.taskId);
            view({
              group,
              recordId: group.people.find((p) => p.participantId === person)?.recordId,
            });
          }}
          study={study}
          inspect={inspect}
        />
      )}
    </section>
  );
}
