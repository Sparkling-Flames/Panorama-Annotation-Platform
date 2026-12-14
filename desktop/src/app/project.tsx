import { Activity, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Archive,
  ChartNoAxesCombined,
  CircleAlert,
  Clock3,
  CornerUpLeft,
  Download,
  FolderOpen,
  HardDrive,
  Images,
  Inbox,
  PackageCheck,
  Users,
  X,
} from "lucide-react";
import type { Asset, ImportReport, IssuePlan, Row } from "../contracts.ts";
import type { Project } from "../project/model.ts";
import { rows } from "../project/rows.ts";
import { summarizeImports } from "../project/receive.ts";
import { Allocation } from "../allocation/Allocation.tsx";
import { companionOf } from "../spaces.ts";
import { Study } from "../evidence/Study.tsx";
import { QualityPanel } from "../quality/QualityPanel.tsx";
import { Review } from "../review/Review.tsx";
import { Frame, useShell } from "../ui/common.tsx";
import { Welcome } from "../ui/Welcome.tsx";
import { RecentProjects, Storage } from "../ui/Storage.tsx";
import { request } from "../ui/bridge.ts";
import { Assignments, countAssignments, emptyFilters } from "../ui/Assignments.tsx";
import { Exports, NewProject } from "../ui/ProjectActions.tsx";
import { ProjectLibrary } from "../ui/ProjectLibrary.tsx";
import "../ui/project.css";

type Session = { project: Project; path: string };
type Dialog = "new" | "allocate" | "export" | "storage" | null;
function ProjectApp() {
  const shell = useShell("project");
  const { t, lang, run, info } = shell;
  const [session, setSession] = useState<Session>();
  const [panel, setPanel] = useState<"images" | "assignments" | "quality">("images");
  const [sheet, setSheet] = useState<Dialog>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [reviewId, setReviewId] = useState("");
  const [evidence, setEvidence] = useState<{ row: Row; record?: string }>();
  const [study, setStudy] = useState<{ fromImage?: string }>();
  const [filters, setFilters] = useState(emptyFilters);
  const project = session?.project;
  const records = useMemo(() => (project ? rows(project) : []), [project]);
  const stats = countAssignments(records);
  const here = evidence?.row ?? records.find((r) => r.task.id === reviewId);
  const inspect = (row: Row, record?: string) => setEvidence({ row, record });
  const companion = here && companionOf(here.manifest, here.task);
  const sibling = companion && records.find((r) => r.task.id === companion.id);
  const close = () => setSheet(null);
  const storageButton = (
    <button className="btn quiet" onClick={() => setSheet("storage")}>
      <HardDrive />
      {t("存储管理", "Storage")}
    </button>
  );
  const storage = sheet === "storage" && (
    <Storage shell={shell} path={session?.path} close={close} />
  );
  function exec<T = string>(
    label: string,
    action: string,
    data?: unknown,
    completed?: (report: T, project: Project) => void,
  ) {
    void run(label, async () => {
      const value = await request<(Session & { report: T; warning?: string }) | undefined>(
        action,
        data,
      );
      if (!value) return;
      setSession({ path: value.path, project: value.project });
      close();
      setIssues([]);
      completed?.(value.report, value.project);
      if (value.warning) shell.report(value.warning);
    });
  }
  if (!project || !session) {
    return (
      <Frame shell={shell} actions={storageButton}>
        <Welcome
          shell={shell}
          create={() => setSheet("new")}
          open={() => exec(t("正在打开项目", "Opening project"), "open")}
        >
          <RecentProjects
            shell={shell}
            open={(path) => exec(t("正在打开项目", "Opening project"), "recent", path)}
          />
        </Welcome>
        {storage}
        {sheet === "new" && (
          <NewProject
            t={t}
            onClose={close}
            create={(name) => exec(t("正在创建项目", "Creating project"), "create", name)}
          />
        )}
      </Frame>
    );
  }
  function add(paired = false) {
    exec<{ added: Asset[]; errors: string[] }>(
      t("正在读取并检查全景图", "Importing and checking panoramas"),
      paired ? "addRGBD" : "addImages",
      undefined,
      (report) => {
        setIssues(report.errors);
        if (report.added.length) {
          setChosen(report.added.map((a) => a.id));
          info(
            t(
              "已导入 " + report.added.length + " 张全景图",
              "Imported " + report.added.length + " images",
            ),
          );
        }
      },
    );
  }
  function receive() {
    exec<ImportReport[]>(
      t("正在按清单核对回件", "Checking returns against issued tasks"),
      "receive",
      undefined,
      (list, updated) => {
        setPanel("assignments");
        const { added, duplicates, conflicts } = summarizeImports(updated, list);
        info(
          t(
            "新增记录 " + added + " · 重复版本 " + duplicates + " · 待查分配 " + conflicts,
            added + " new records · " + duplicates + " duplicates · " + conflicts + " unresolved",
          ),
        );
        setIssues(
          list.map(
            (r) =>
              r.file +
              " · " +
              (r.error ??
                t(
                  "新增 " + r.added + "，重复 " + r.duplicates + "，待查 " + r.conflicts,
                  r.added + " new, " + r.duplicates + " duplicates, " + r.conflicts + " unresolved",
                )),
          ),
        );
      },
    );
  }
  function issue(plan: IssuePlan) {
    exec<string[]>(
      t("正在生成并核对个人包", "Preparing individual packages"),
      "issue",
      plan,
      (paths) => {
        setPanel("assignments");
        setChosen([]);
        info(
          t(
            "已生成 " + paths.length + " 个个人任务包。请分别交给对应人员。",
            "Created " + paths.length + " task packages. Send each file to the assigned person.",
          ),
        );
        setIssues(paths);
      },
    );
  }
  const saved = (path: string) => info(t("已保存至 ", "Saved to ") + path);
  const leave = () =>
    void run(t("正在关闭项目", "Closing project"), async () => {
      await request("close");
      setSession(undefined);
      setReviewId("");
      setFilters(emptyFilters);
      setChosen([]);
      setIssues([]);
      setPanel("images");
    });
  function sendFeedback(recordId: string, feedback: string) {
    exec(
      t("正在生成返工包", "Creating feedback package"),
      "feedback",
      { recordId, feedback },
      (path) => {
        saved(path);
        setReviewId("");
        setPanel("assignments");
      },
    );
  }
  function resolve(recordId: string, reason: string, done: () => void) {
    exec(
      t("正在记录选用依据", "Recording your decision"),
      "resolve",
      { recordId, reason, assignmentId: reviewId },
      () => {
        done();
        info(t("已记录选用版本和理由。", "Version choice recorded."));
      },
    );
  }
  return (
    <Frame
      shell={shell}
      trail={
        <div className="open-project clip" title={session.path}>
          <FolderOpen size={17} />
          <b className="clip">{project.name}</b>
        </div>
      }
      actions={
        here || study ? null : (
          <>
            {storageButton}
            <button
              className="btn quiet"
              onClick={() => exec(t("正在备份项目", "Backing up"), "backup", undefined, saved)}
            >
              <Archive />
              {t("备份项目", "Back up")}
            </button>
            <button className="btn" disabled={!records.length} onClick={() => setSheet("export")}>
              <Download />
              {t("导出数据", "Export data")}
            </button>
            <button className="btn primary" disabled={!records.length} onClick={receive}>
              <Inbox />
              {t("导入结果", "Import results")}
            </button>
            <button
              className="icon-btn"
              onClick={leave}
              title={t("关闭项目", "Close project")}
              aria-label={t("关闭项目", "Close project")}
            >
              <X />
            </button>
          </>
        )
      }
    >
      {study && (
        <div className="review-space" style={here ? { display: "none" } : undefined}>
          <Study
            initialTask={study.fromImage}
            project={project}
            rows={records}
            lang={lang}
            t={t}
            exit={() => setStudy(undefined)}
            open={inspect}
            download={(id) =>
              exec(t("正在导出复核版本", "Exporting reviews"), id ? "final" : "reviews", id, saved)
            }
            save={(plan, done) =>
              exec<string>(t("正在保存复核", "Saving review"), "saveReview", plan, (id) => {
                done(id);
                info(t("复核已另存，输入版本已固定。", "Review saved with its input versions."));
              })
            }
          />
        </div>
      )}
      {here && (
        <div className="review-space">
          <Review
            key={here.task.id}
            row={here}
            initialRecordId={evidence?.record}
            openedFrom={evidence && (study ? "study" : "image")}
            companionSpace={study ? undefined : companion?.space}
            companion={study ? undefined : sibling?.selected?.revision.ring}
            lang={lang}
            assetName={project.assets.find((a) => a.id === here.task.media.id)?.name ?? ""}
            onBack={() => (evidence ? setEvidence(undefined) : setReviewId(""))}
            onFeedback={sendFeedback}
            onResolve={resolve}
          />
        </div>
      )}
      {/* Keep the current image and viewport, but detach its shortcuts while reviewing. */}
      <Activity mode={here || study ? "hidden" : "visible"}>
        <div className="project-desk">
          <aside className="project-summary">
            <h3>{t("项目工作区", "Workspace")}</h3>
            <nav className="project-tabs">
              <button aria-pressed={panel === "images"} onClick={() => setPanel("images")}>
                <Images />
                {t("全景素材", "Images")} <b>{project.assets.length}</b>
              </button>
              <button
                aria-pressed={panel === "assignments"}
                onClick={() => setPanel("assignments")}
              >
                <PackageCheck />
                {t("发放与回收", "Assignments")} <b>{records.length}</b>
              </button>
              <button disabled={!records.some((r) => !r.task.source)} onClick={() => setStudy({})}>
                <Users />
                {t("多人复核", "Group review")}
              </button>
              <button
                aria-pressed={panel === "quality"}
                disabled={!records.length}
                onClick={() => setPanel("quality")}
              >
                <ChartNoAxesCombined />
                {t("质量复核", "Quality review")}
              </button>
            </nav>
            <div className="summary-metrics">
              <h3>{t("定稿回收进度", "Return progress")}</h3>
              <div className="return-count">
                <b>{stats.received}</b> / {stats.total}
                <span>{t("已收 / 分配", "Received / assigned")}</span>
              </div>
              <progress
                aria-label={t("定稿回收进度", "Return progress")}
                aria-valuetext={stats.total ? undefined : t("暂无分配", "No assignments")}
                value={stats.received}
                max={stats.total || 1}
              />
              <span>
                <Clock3 /> {t("未收定稿", "Outstanding")} <b>{stats.pending}</b>
              </span>
              <span className={stats.conflicts ? "danger" : ""}>
                <CircleAlert /> {t("待处理", "Conflicts")} <b>{stats.conflicts}</b>
              </span>
              <span>
                <CornerUpLeft /> {t("返工", "Feedback")} <b>{stats.returned}</b>
              </span>
            </div>
            <div className="project-path" title={session.path}>
              <h3>
                <HardDrive size={15} />
                {t("本机文件", "Local file")}
              </h3>
              <span dir="ltr">{session.path.split(/[\\/]/).at(-1)}</span>
            </div>
          </aside>
          <div className="project-main">
            {issues.length > 0 && (
              <div className="file-report">
                <div>
                  {issues.map((text, i) => (
                    <div key={i}>{text}</div>
                  ))}
                </div>
                <button
                  className="icon-btn"
                  aria-label={t("关闭文件清单", "Dismiss files")}
                  onClick={() => setIssues([])}
                >
                  <X />
                </button>
              </div>
            )}
            {panel === "images" ? (
              <ProjectLibrary
                t={t}
                lang={lang}
                groundTruth={project.groundTruth}
                reviews={project.reviews}
                study={(id) => setStudy({ fromImage: id })}
                inspect={inspect}
                addGT={() =>
                  exec<number>(
                    t("正在核对原始 GT", "Checking reference layouts"),
                    "addGT",
                    undefined,
                    (n) => info(t("新增 " + n + " 张原始 GT", "Added " + n + " reference layouts")),
                  )
                }
                rows={records}
                assets={project.assets}
                selected={chosen}
                change={setChosen}
                add={() => add()}
                addRGBD={() => add(true)}
                issue={() => setSheet("allocate")}
              />
            ) : panel === "quality" ? (
              <QualityPanel
                project={project}
                rows={records}
                t={t}
                lang={lang}
                inspect={inspect}
                study={(id) => setStudy({ fromImage: id })}
                download={() =>
                  exec(
                    t("正在导出质量复核", "Exporting quality review"),
                    "quality",
                    undefined,
                    saved,
                  )
                }
              />
            ) : (
              <Assignments
                rows={records}
                project={project}
                filters={filters}
                onFilter={setFilters}
                t={t}
                review={setReviewId}
                resend={(id) => exec(t("重新导出原包", "Recreating package"), "resend", id, saved)}
                toggle={(assignmentId, disabled) =>
                  exec(t("更新分配状态", "Updating status"), "disable", {
                    assignmentId,
                    disabled,
                  })
                }
              />
            )}
          </div>
        </div>
      </Activity>
      {storage}
      {sheet === "allocate" && (
        <Allocation
          project={project}
          history={records}
          initialIds={chosen}
          lang={lang}
          onClose={close}
          onSubmit={issue}
        />
      )}
      {sheet === "export" && (
        <Exports
          project={project}
          t={t}
          onClose={close}
          onSubmit={(format, batch) => exec(t("正在导出数据", "Exporting"), format, batch, saved)}
        />
      )}
    </Frame>
  );
}
createRoot(document.getElementById("root")!).render(<ProjectApp />);
