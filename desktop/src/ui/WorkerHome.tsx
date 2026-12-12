import { useEffect, useState } from "react";
import {
  ArrowRight,
  CircleCheck,
  FolderOpen,
  FolderSync,
  History,
  PackageOpen,
  ShieldCheck,
} from "lucide-react";
import type { Manifest, Work } from "../contracts.ts";
import type { Recent } from "../storage/worker.ts";
import { Frame, type Shell } from "./common.tsx";
import { Welcome } from "./Welcome.tsx";
import { request } from "./bridge.ts";
import "./worker.css";

type Library = { items: Recent[]; folder: string };
type Props = { shell: Shell; setWork: (w: Work | null) => void };

export function WorkerHome({ shell, setWork }: Props) {
  const { t, lang, run, report } = shell;
  const [library, setLibrary] = useState<Library>();
  useEffect(() => {
    void request<Library>("list")
      .then(setLibrary)
      .catch((error) =>
        report(t("请切换到可用的工作目录。", "Choose an accessible workspace. ") + error.message),
      );
  }, []);
  function changeFolder() {
    void run(t("更新目录", "Changing folder"), async () => {
      const next = await request<Library | undefined>("changeFolder");
      if (next) setLibrary(next);
    });
  }
  function open(action: "open" | "resume" | "restore", file?: string) {
    void run(
      action === "resume"
        ? t("正在恢复进度", "Resuming work")
        : t("正在检查任务包和全景图", "Checking the task package and its images"),
      async () => {
        const work = await request<Work | undefined>(action, file);
        if (work) setWork(work);
      },
    );
  }
  return (
    <Frame
      shell={shell}
      actions={
        <button className="btn quiet" onClick={() => void request("folder").catch(report)}>
          <FolderOpen />
          {t("工作目录", "Workspace")}
        </button>
      }
    >
      <Welcome
        shell={shell}
        open={() => open("open")}
        extra={
          <button className="btn large" onClick={() => open("restore")}>
            <History />
            {t("从副本恢复", "Restore a backup")}
          </button>
        }
      >
        <section className="recent-list">
          <div className="recent-head">
            <h3>
              <History size={17} />
              {t("本机任务", "Saved on this computer")}
            </h3>
            <button className="link muted" title={library?.folder} onClick={changeFolder}>
              <FolderSync />
              {t("切换目录", "Change folder")}
            </button>
          </div>
          {library &&
            (!library.items.length ? (
              <div className="home-path">
                <FolderOpen size={17} />
                <span>{t("进度将保存到", "Work will be saved in")}</span>
                <span className="clip" title={library.folder}>
                  {library.folder}
                </span>
              </div>
            ) : (
              <div className="local-entries">
                {library.items.map((item) => (
                  <button
                    className="local-record"
                    key={item.file}
                    disabled={!!item.error}
                    title={item.error || item.file}
                    onClick={() => open("resume", item.file)}
                  >
                    <PackageOpen />
                    <b className="clip">
                      {item.error
                        ? t("无法读取", "Unavailable")
                        : item.person + " · " + item.packageId.slice(0, 8)}
                    </b>
                    <span className="muted">
                      {item.recovery ? t("恢复副本", "Backup") : t("个人任务", "Assignment")}
                    </span>
                    <span className="muted">
                      {item.modified
                        ? new Date(item.modified).toLocaleString(lang === "zh" ? "zh-CN" : "en-GB")
                        : "—"}
                    </span>
                    <span>
                      {item.done} / {item.count} {t("已定稿", "final")}
                    </span>
                    <ArrowRight />
                  </button>
                ))}
              </div>
            ))}
        </section>
      </Welcome>
    </Frame>
  );
}

export function Notice({ shell, setWork, m }: { m: Manifest } & Props) {
  const { t, run } = shell;
  const finish = (action: "close" | "consent") =>
    void run(t("正在打开", "Opening"), async () => {
      const work = await request<Work | undefined>(action);
      setWork(work ?? null);
    });
  return (
    <Frame shell={shell}>
      <section className="notice-wrap">
        <div className="notice stack">
          <div className="kicker">
            <ShieldCheck />
            {t("任务告知", "Assignment notice")}
          </div>
          <h2>{t("请核对你的任务包", "Check your task package")}</h2>
          <div className="notice-meta">
            <b>{m.participantId}</b>
            <span>
              {new Set(m.tasks.map((j) => j.media.id)).size} {t("张全景", "panoramas")}
              {m.tasks[0].space && (
                <>
                  {" "}
                  ·{" "}
                  {m.tasks[0].space.kind === "doorway"
                    ? t("门洞分房", "Doorway")
                    : t("候选范围", "Scopes")}{" "}
                  · {m.tasks.length} {t("项", "tasks")}
                </>
              )}
            </span>
            <span>
              {t("包号", "Package")} {m.packageId.slice(0, 8)}
            </span>
            <span>{m.tasks[0].purpose === "trial" ? t("试标", "Trial") : t("正式", "Formal")}</span>
          </div>
          <div className="tip note-text">{m.notice.text}</div>
          <h3>{t("会记录哪些内容", "What is recorded")}</h3>
          <p>
            {t(
              "交回文件含你的代号、定稿和修订、初始点位、输入方式（拖画或分点）、显示和采用过的规整建议、实际目标、说明、活动时间估计和本次确认。不会包含全景原图或未定稿的草稿。",
              "Your return file contains your code, finalized versions, initial points, input method (drag or two clicks), displayed suggestions, decisions, target, notes, estimated active time and this acknowledgement. It excludes original photos and unfinished drafts.",
            )}
          </p>
          <p>
            {t(
              "程序不会自动上传。完成后导出 .panoresult 文件，按项目要求自行交回。若代号有误或不同意本次告知，请退出并联系发放人。",
              "Nothing is uploaded automatically. Export a .panoresult file and return it as instructed. If the code is wrong or you do not agree, go back and contact the organizer.",
            )}
          </p>
          <div className="inline notice-actions">
            <button className="btn" onClick={() => finish("close")}>
              {t("退出任务", "Go back")}
            </button>
            <button className="btn primary" onClick={() => finish("consent")}>
              <CircleCheck />
              {t("确认并开始", "Confirm and start")}
            </button>
          </div>
        </div>
      </section>
    </Frame>
  );
}
