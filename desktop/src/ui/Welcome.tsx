import type { ReactNode } from "react";
import { Box, FolderOpen, HardDrive, PackageOpen, Plus, ScanLine } from "lucide-react";
import { RELEASE } from "../contracts.ts";
import type { Shell } from "./common.tsx";

// Parallel floor and ceiling loops show the same six pairs, including the short return.
function RoomDrawing() {
  const floor = [
    [48, 218],
    [222, 131],
    [446, 243],
    [320, 306],
    [248, 270],
    [200, 294],
  ];
  const outline = floor.map(([x, y]) => x + "," + y).join(" ");
  return (
    <svg
      viewBox="0 0 494 350"
      className="room-drawing"
      aria-hidden="true"
      fill="none"
      strokeLinejoin="round"
    >
      <defs>
        <pattern id="grid" width="44" height="22" patternUnits="userSpaceOnUse">
          <path d="M0 0l44 22M44 0 0 22" stroke="#accbff" strokeWidth=".8" opacity=".3" />
        </pattern>
        <linearGradient id="floor" x2=".25" y2="1">
          <stop stopColor="#3869d6" />
          <stop offset="1" stopColor="#163371" />
        </linearGradient>
        <linearGradient id="wall" x2=".55" y2="1">
          <stop stopColor="#599dff" />
          <stop offset="1" stopColor="#2553b9" />
        </linearGradient>
      </defs>
      <path d="M18 62V32h30m398 0h30v30M18 288v30h30m398 0h30v-30" stroke="#9dbfff" opacity=".45" />
      <path
        d="M246 332 14 216 221 112 481 242 322 322"
        stroke="#a9cbff"
        opacity=".45"
        strokeDasharray="3 5"
      />
      <path d="M48 218v10l152 76 48-24 72 36 126-63v-10" fill="#112750" stroke="#658edc" />
      <polygon points={outline} fill="url(#floor)" />
      <polygon points={outline} fill="url(#grid)" />
      <path d="M48 218V128L222 41v90Z" fill="url(#wall)" />
      <path d="M222 41l224 112v90L222 131Z" fill="#284d9b" />
      <g stroke="#9cc8ff" strokeWidth="1.35">
        <path d="M90 135 178 91v45l-88 44Z" fill="#173675" />
        <path d="M96 177v-39l82-41M134 113v45m-44-1 88-44" />
        <path d="M349 195v-65l48 24v65" fill="#142d62" />
        <path d="M355 192v-53l42 21M349 195l6-3" />
        <path d="M259 90l51 25v27l-51-25Z" fill="#4578d4" />
      </g>
      <path d="M48 212l174-87 127 64m48 24 49 24" stroke="#95beff" />
      <path
        d="M48 218V128l152 76 48-24 72 36 126-63v90l-126 63-72-36-48 24Z"
        fill="#9cc8ff"
        fillOpacity=".09"
      />
      <g stroke="#cbe5ff" strokeWidth="1.6">
        <polygon points={outline} />
        <polygon points={outline} transform="translate(0 -90)" />
      </g>
      <path
        d="m237 216-77-13a84 42 0 0 1 114-24Z"
        fill="#92ccff"
        fillOpacity=".28"
        stroke="#dceeff"
        strokeDasharray="4 4"
      />
      <ellipse cx="237" cy="216" rx="38" ry="19" stroke="#a1d5ff" strokeDasharray="2 4" />
      <circle cx="237" cy="216" r="6" fill="#fff" stroke="#2870e0" strokeWidth="3" />
      {floor.map(([x, y], i) => (
        <g key={x} stroke={i === 3 ? "#ffc567" : "#e0f0ff"} strokeWidth={i === 3 ? 2.6 : 1.6}>
          <path d={`M${x} ${y + 16}v-122`} strokeDasharray="2 4" opacity=".6" strokeWidth="1" />
          <path d={`M${x} ${y}v-90`} />
          {[y - 90, y].map((cy) => (
            <circle
              key={cy}
              cx={x}
              cy={cy}
              r={i === 3 ? 5.2 : 3.8}
              fill={i === 3 ? "#ffc567" : "#184597"}
            />
          ))}
        </g>
      ))}
      <path d="M11 0h-22M0-11v22" transform="translate(395 81)" stroke="#80baff" />
      <circle cx="395" cy="81" r="5" stroke="#80baff" />
    </svg>
  );
}

export function Welcome({
  shell,
  open,
  create,
  extra,
  children,
}: {
  shell: Shell;
  open: () => void;
  create?: () => void;
  extra?: ReactNode;
  children?: ReactNode;
}) {
  const { t, role } = shell;
  const project = role === "project";
  return (
    <div className="welcome-wrap">
      <div className="welcome">
        <div className="hero">
          <div className="intro">
            <div className="kicker">
              {project ? <Box /> : <ScanLine />}
              {project ? t("项目工作区", "Project workspace") : t("个人工作区", "My workspace")}
            </div>
            <h1>
              {project
                ? t("管理全景标注项目", "Panorama projects")
                : t("开始全景标注", "Label a panorama")}
            </h1>
            <p>
              {project
                ? t(
                    "导入全景图，按人分配任务。收回结果后，在原图上核对每个墙角和规整记录。",
                    "Import panoramas and assign tasks. Review each returned corner and adjustment on the original image.",
                  )
                : t(
                    "打开你的 .panotask 文件。从墙顶拖到墙脚画一角，也可先点上端再点下端。进度保存在本机，定稿后导出结果交回。",
                    "Open your .panotask file. Drag each corner from ceiling to floor, or click the top then the bottom. Progress is saved locally. Finalize and export your results to return them.",
                  )}
            </p>
            <div className="inline">
              {project && (
                <button className="btn primary large" onClick={create}>
                  <Plus />
                  {t("新建项目", "New project")}
                </button>
              )}
              <button className={"btn large" + (project ? "" : " primary")} onClick={open}>
                {project ? <FolderOpen /> : <PackageOpen />}
                {project ? t("打开项目", "Open project") : t("打开任务包", "Open task package")}
              </button>
              {extra}
            </div>
          </div>
          <div className="drawing-board">
            <RoomDrawing />
          </div>
        </div>
        {children}
        <div className="welcome-foot">
          <span>
            <HardDrive size={15} />
            {t("离线可用，无需登录", "Works offline without sign-in")}
          </span>
          <span>PanoLayout {RELEASE}</span>
        </div>
      </div>
    </div>
  );
}
