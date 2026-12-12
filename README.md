# Panorama Annotation Platform · 全景房间布局标注与复核

**PanoLayout 1.0.1 · Windows x64 离线试标版**。研究者在本机制包，标注者解压一次通用程序，收到个人任务包后独立画图，完成后交回结果文件。全程不需要账户、云服务器或本地 HTTP 服务。项目与 HOHONET 研究仓库保持独立。

## 第一次使用

在交付目录 `desktop/dist/release/` 双击 `先看这里.html` 可离线查看实景图解。下列压缩包请分别全部解压，保留整个目录，直接运行其中的程序。发行文件由本地构建产生，源码仓库不跟踪这些 ZIP。

| 谁使用 | 打开哪个文件 | 接下来做什么 |
| --- | --- | --- |
| 负责人 | `PanoProject-1.0.1-win-x64.zip` → `PanoProject.exe` | 新建本地项目，导入 2:1 的全景，按人生成任务包。保留项目文件。详见[项目端说明](desktop/help/project.txt) |
| 标注者 | `PanoLabel-1.0.1-win-x64.zip` → `PanoLabel.exe` | 打开自己的 `.panotask`，按上、下端点画墙角。逐图定稿，再导出 `.panoresult` 交回。详见[标注端说明](desktop/help/worker.txt) |
| 本机体验 | `PanoExample-1.0.1.zip` | 标注端打开 DEMO-A 试规整，或 DEMO-M 试纯手工。项目端打开 `Example.panoproj` 导入练习结果。详见[练习说明](desktop/help/example.txt) |

通常只发给每人标注端 ZIP 和本人任务包。请先用两台目标电脑做一次小范围收发。当前版本未签名，使用前请核实来源。更新前先备份项目，标注者另存恢复副本并保留原包。多个参与者的结构共识、专家裁决和门洞分房尚未实施。

## 从这里开始

| 想了解的内容 | OpenSpec 工件 |
| --- | --- |
| 产品范围、首版交付与四阶段顺序 | [离线版提案](openspec/changes/rebuild-offline-panorama-platform/proposal.md) |
| 一张图片怎样分发、恢复和交回 | [个人任务包](openspec/changes/rebuild-offline-panorama-platform/specs/offline-task-exchange/spec.md) · [本机记录与回收](openspec/changes/rebuild-offline-panorama-platform/specs/local-work-records/spec.md) |
| 怎样画墙角并预览规整 | [标注工作区](openspec/changes/rebuild-offline-panorama-platform/specs/panorama-layout-editing/spec.md) · [曼哈顿辅助](openspec/changes/rebuild-offline-panorama-platform/specs/manhattan-assistance/spec.md) |
| 专家怎样核实短墙和门洞目标 | [逐角复核](openspec/changes/rebuild-offline-panorama-platform/specs/structural-review/spec.md) · [门洞分房](openspec/changes/rebuild-offline-panorama-platform/specs/doorway-targets/spec.md) |
| 旧实现取舍、文件格式、几何与共识算法 | [设计与迁移](openspec/changes/rebuild-offline-panorama-platform/design.md) |
| 分阶段实施范围和验收证据 | [任务清单](openspec/changes/rebuild-offline-panorama-platform/tasks.md) |

## 状态与协作

新的 `rebuild-offline-panorama-platform` 已获用户确认。按照 [AGENTS.md](AGENTS.md) 在独立的 `desktop/` 实施阶段 1–2。试标环境与未验项见[验收记录](openspec/changes/rebuild-offline-panorama-platform/evidence/windows-v1.md)。整体验收后再同步至 `openspec/specs/` 并归档。

旧 [Web 平台](openspec/changes/build-panorama-annotation-platform-v1/proposal.md)及其三维工作区方案均已暂停，未验收、未同步或归档。旧代码、测试和已完成事项仍可查阅。旧版完成比例不代表离线版进度。

## 开发者检查

桌面端使用独立的依赖锁。在 Windows x64 普通用户会话中用 Node.js 24 和 npm 构建，打包调用 Windows 的 `tar.exe`。首次准备依赖时需要取得 Electron 的 Windows 运行时。下列步骤只在开发电脑上执行。

```powershell
Set-Location desktop
npm.cmd ci
# 当 npm 未执行 Electron 的安装脚本，且缺少运行时文件时补齐
if (-not (Test-Path -LiteralPath node_modules/electron/dist/electron.exe)) {
    node node_modules/electron/install.js
}
npm.cmd run typecheck
npm.cmd test
npm.cmd run package
npm.cmd run test:portable
Set-Location ..
```

`package` 只生成两个程序 ZIP。程序、类型检查、常规测试与启动检查均无需数据集。可选的本机练习和图解需另备[三张本地全景](desktop/samples/README.md)。本次试标采用 Matterport3D 实景。原图、私有配置、练习包和内嵌截图的图解均不进入源码仓库。发放时请另选有权分发的图片。

仓库开发环境使用 Node.js `>= 24.0.0 < 25` 和 OpenSpec CLI `1.6.0`。下列命令用于开发者核对规划状态。

```powershell
openspec.cmd doctor
openspec.cmd status --change rebuild-offline-panorama-platform
openspec.cmd validate --all --strict --json
git status --short
```

## 旧 Web 服务的生产配置

仅旧服务器部署需要以下设置。生产模式（`DJANGO_DEBUG` 非 `true`）启动前必须通过运行环境注入 `DJANGO_SECRET_KEY`、`DJANGO_ALLOWED_HOSTS`、`POSTGRES_PASSWORD`、`COS_BUCKET`、`COS_REGION`、`COS_SECRET_ID` 和 `COS_SECRET_KEY`。`COS_SESSION_TOKEN` 仅在使用临时凭据时注入。任何真实值都不得提交到仓库或写入业务数据库。
