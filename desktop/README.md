# 离线版开发指南

[使用与分发](../README.md) · [深度参考与数据兼容性](DEPTH.md) · [产品设计](../openspec/changes/rebuild-offline-panorama-platform/design.md) · [实施与验收](../openspec/changes/rebuild-offline-panorama-platform/tasks.md) · [素材与练习](samples/README.md)

## 本机启动

在 Windows x64 普通用户会话中使用 Node.js 24、npm 和系统 `tar.exe`。在仓库根目录进入 `desktop/`。依赖安装、测试和打包均使用该目录的 package-lock.json。

```powershell
Set-Location desktop
npm.cmd ci
if (-not (Test-Path -LiteralPath node_modules/electron/dist/electron.exe)) {
    node node_modules/electron/install.js
}
npm.cmd run typecheck
npm.cmd run package
npm.cmd run test:portable
```

首次安装需要获取 Electron 运行时。以上步骤不需要个人数据。打包后打开 `dist/windows/PanoLabel/PanoLabel.exe` 或 `dist/windows/PanoProject/PanoProject.exe`。

| 目的 | 在 `desktop/` 运行 |
| --- | --- |
| 已有解压目录，只更新应用代码 | `npm.cmd run build` |
| 刷新本机程序和两份随包说明，跳过 ZIP | `npm.cmd run package -- --no-zip` |
| 分发两端程序，各生成一份 ZIP | `npm.cmd run package` |
| 同时生成本机练习包 | 先配置[练习素材](samples/README.md)，再运行 `npm.cmd run release` |

两端的 `README.txt` 由[打包脚本](scripts/package.mjs)分别从[标注端手册](help/worker.txt)和[管理端手册](help/project.txt)复制。修改源稿即可。公开下载文件名以[发布页](../README.md#下载)为准。

若常用解压目录正被占用，可在同一 PowerShell 会话中执行 `$env:PANO_APP_DIR = "dist/windows-local"` 再构建、打包和运行使用该目录的桌面演练。ZIP 仍写入 `dist/release/`。

## 小步重构

1. **一次只处理一个问题。** 先沿一个真实操作找到状态由谁写入、谁读取。修缺陷先让关键用例失败，再做最小修复。只整理代码时，用已有用例核对行为。
2. **同一条规则只维护一处。** 全景和透视拖点都用 [drawingSurfaces](src/editor/projections.ts) 判断门槛两端是否连墙。共享这个判断，两个视图各自处理鼠标和投影。仅仅写法相似的代码可以保留在原处。
3. **在输入边界校验。** 打开旧项目、导入回件、恢复副本时保留必要检查。内部函数接收校验后的值，避免逐层填默认值或吞掉错误。保存成功后才用 [withSavedDraft](src/core/work.ts) 更新草稿状态。
4. **按影响选择验证。** 改一条几何规则，先跑对应逻辑组。跨窗口交互再跑 Windows 演练。改到发包、回收和复核之间的衔接时跑全流程。共用场景只维护一份。

## 修改功能从哪里开始

透视用 [lens.ts](src/editor/lens.ts) 做双向投影和采样，[Perspective.tsx](src/editor/Perspective.tsx) 只处理视角、图层和拖动。层高由 [level.ts](src/geometry/level.ts) 从同一份整圈结果重算，最近的墙角决定可调上限。配对深度由 [depth.ts](src/media/depth.ts) 处理，只随明确授权的任务包发送。回件保存查看状态，不重复带回图片。

| 需求 | 主要入口 | 需要一起核对的边界 |
| --- | --- | --- |
| 标注操作、撤销、草稿 | [编辑器](src/editor/Editor.tsx) → [历史](src/core/history.ts) → [工作记录](src/core/work.ts) | [恢复校验](src/validation/drawing.ts)要能从两侧核对采纳步骤。手动编辑独立入栈 |
| 曼哈顿辅助 | [投影](src/geometry/projection.ts) · [建议与回放](src/geometry/fit.ts) · [几何检查](src/geometry/validation.ts) | 新请求走 `suggest`，回放走记录的 `fit`。保留角的数量、顺序、身份与原始端点 |
| 门洞、候选空间 | [空间关系](src/spaces.ts) · [封口对照](src/editor/projections.ts) · [主轴](src/geometry/axes.ts) · [校验](src/validation/spaces.ts) | 两室独立闭合。`door-axis-1` 允许引用同包对侧定稿的实体墙方向，引用随版本校验 |
| 制包、收件和选稿 | [发放](src/project/issue.ts) → [导入](src/project/receive.ts) → [冲突与选稿](src/project/rows.ts) → [导出](src/project/exports.ts) | [版本末端](src/revisions.ts)按父子关系判断。同号异稿需要按记录身份区分 |
| 按图对照 | [图片视图](src/evidence/ImageCompare.tsx) · [同图任务与比较](src/evidence/useComparison.ts) · [标注方式](src/project/method.ts) | 两个入口共用 `imageTargets` 和首稿资格规则。浏览状态只留在当前项目界面，查阅原答按 `recordId` 定位 |
| 复核与专家版本 | [回件界面](src/review/Review.tsx) · [证据界面](src/evidence/Study.tsx) · [共识](src/consensus/) · [决策](src/project/decisions.ts) | 独立稿、共识和专家副本分别保存。新增显示项不应改变选稿逻辑 |
| 项目备份与恢复 | [项目命令](src/main/projectEngine.ts) → [备份与恢复](src/storage/snapshots.ts) → [项目文件](src/storage/project.ts) | 项目提交与自动备份分开处理。备份失败不能撤销已提交的改动，恢复另存新文件 |
| 质量复核 | [分组和同伴](src/project/targets.ts) · [逐人对照](src/quality/report.ts) · [底面交并比](src/geometry/floor.ts) · [分批计算与导出](src/quality/scan.ts) | 对同一任务的独立首稿逐人移除、重算。缓存绑定项目快照，`pano-quality-1` 仅供只读核查 |

[点位和轮廓](src/model.ts)以归一化全景坐标保存。向下拖画的上下点共用经度，独立点击则按跨接缝的短弧中点推算方位。以相机高度为一个单位，先用墙脚的俯角求水平距离，再用墙顶的仰角求高度。这里没有固定 1.6 米的尺度假设。

### 新增命令或字段

1. 先查[数据契约](src/contracts.ts)和对应的 [OpenSpec 规范](../openspec/changes/rebuild-offline-panorama-platform/specs/)。新增持久化字段时，核对读写校验、旧文件恢复及导出范围。
2. 界面从 [app](src/app/) 组装。通用窗口控件与[调用入口](src/ui/bridge.ts)在 `ui/`。功能组件不导入应用入口或 SQLite 模块。
3. 涉及文件时，从 [main](src/main/) 的角色入口追到相应的 `*Engine.ts`。[storage](src/storage/) 管项目和工作文件，[media](src/media/) 管图片与交换包。几何、版本选择和共识计算不需要 Electron。
4. [构建脚本](scripts/build.mjs)检查双端是否引入目录外的模块，以及标注端是否误引项目端模块。若移动入口，保留这项检查。

## 选择验证范围

在 `desktop/` 目录按改动选组。每组都有常规测试和 Windows 界面演练，组名可组合。常规测试直接跑逻辑和组件，不需要个人数据、练习包或 Electron 窗口。

```powershell
npm.cmd test -- editor assist
npm.cmd run test:win -- spaces
npm.cmd run test:e2e
```

| 组名 | 常规测试 `npm.cmd test -- 组名` | Windows 演练 `npm.cmd run test:win -- 组名` |
| --- | --- | --- |
| `editor` | 画角、锁列、排序、透视与放大 | [跨缝原点、三维中断与恢复](tests/preview.test.mjs) |
| `assist` | 曼哈顿、单角与整圈、层高、撤销 | [斜墙、锁墙、短墙与凹口](tests/structure.test.mjs)、[调高与返工](tests/flow.test.mjs) |
| `worker` | 草稿、保存队列、标注端工作区 | [强退续画、换目录、部分稿与修订](tests/manual.test.mjs) |
| `project` | 项目、发包、回收、冲突、备份 | [实图调高、撤销重做、回收、返工与备份](tests/flow.test.mjs) |
| `spaces` | 范围设定、封口、特殊情况定稿 | [候选范围与门洞双室](tests/spaces.test.mjs)、普通任务的 OOS 与门洞报告（`reports.test.mjs`） |
| `review` | 角组、墙段、个人对照、质量与专家副本 | [六人混合使用辅助](tests/mixed.test.mjs)和[两条三人复核流程](tests/group.test.mjs) |
| `system` | 文件、图片、输入校验、后台与打包 | 首次启动、只读目录、导入时关闭窗口 |

**多人全流程**用 `npm.cmd run test:e2e`，等同于 `npm.cmd run test:win -- review`。前两条需要[普通实图配置](samples/README.md)，第三条自行生成校准图。三个场景都从管理端建项发包开始，标注端在独立工作区从空白起画。脚本作答只验证软件行为。此命令不读取历史项目。

1. **采纳个人稿**。一份保留短墙、两份省略。分批导入，检查两人时仅对照、三人时形成共识，再追溯落选角、放弃副本、采纳个人稿，核对导出 JSON 的来源、人数和点位。
2. **专家修订共识**。三人在同一段墙上画出互不对应的转折。筛选无人直连，切换争议墙并查看落选角原稿。对纯手工任务的共识副本预览三维、规整和统一层高，关项目后重开，核对导出的任务方式、辅助来源、角序与墙脚。
3. **六人混合使用辅助**。合成校准图上改变角序、方向和点击偏差，分别执行未使用、规整、规整后等高、放弃、撤销、规整后手改。逆序回收，核对每人的原点、操作、首稿、对应角及墙段。按当前正式算法，用提交点独立复算四个角的中位数。此项不评价研究原型或真实人员的采纳效果。

[独立几何检查](tests/oracle.mjs)直接从导出点反算平面和高度，检查四角房间的正交性、墙脚和层高，以及实景局部规整中的角序、凹凸和墙长。素材库对不同图案核对名称与显示像素。三维演练检查白模、线框与纹理在房间表面上的画面差异，仍需人工检查纹理语义和交互体验。

**历史回放**用 `npm.cmd run test:history`，只读打开 `dist/管理者试用/历史标注复核.panoproj`。用 `PANO_HISTORY` 可指定项目副本。包含 review 组的报告在找到默认项目或指定路径时也会运行此项。回放检查逐角投票、纵坐标中位数和逐墙直连。

将独立核对过的预期值保存在本机 `tests/history.local`（JSON，不提交）。`image` 为不含扩展名的图片名，`target` 为目标名，`n` 为该组人数，`votes` 和 `direct` 分别为按序排列的入选角票数与墙段直连人数，`totals` 依次记录图片数、组数、作答人次和闭环组数。指定项目后缺失基线会报错。样本变化时先核对回件和目标分类，不直接用新输出替换预期。

**公开 CI** 将两份发行 ZIP 解压到空目录，设置 `PANO_APP_DIR` 后运行 `node tests/run.mjs --ci`，包含双端启动、素材库和六人混合流程，不读取私有实景。Windows 分组运行前核对两个 EXE、应用资源与源码版本，启动时再核对 Electron 的应用身份和版本。版本相同仍需确保已用当前源码构建。

**生成离线报告**。在 `desktop/` 执行 `npm.cmd run test:report -- review`，完成后直接打开 `dist/tests/index.html`。按测试类型、结果或关键词筛选。该命令执行所选组的逻辑、组件及 Windows 演练，可组合组名，省略组名会执行全部组。页面只显示本次运行，详细错误留在终端，失败仍返回非零退出码。只跑逻辑与组件请用 `npm.cmd test -- review`。

**运行准备**按[素材说明](samples/README.md)配置本机实图。全流程只需普通实图配置；`spaces` 同时使用多空间配置；`editor`、`worker` 和 `system` 还要用 `npm.cmd run example` 生成普通练习 ZIP。Windows 演练使用本地程序与临时独立工作区。先构建最新程序，目录依次取 `PANO_APP_DIR`、`dist/windows` 或当前内部版本的 `dist/windows-<版本>`。

`npm.cmd test` 运行全部常规测试。`npm.cmd run test:portable` 仅核对程序启动和素材列表，无需实图。`npm.cmd run test:release` 串行运行全部 Windows 组，包含全流程。组合运行时，共用的调高与返工场景只跑一次。新增测试时维护[测试目录](tests/)的分组入口 `run.mjs`，文件名规则优先于目录。

在仓库根目录用 OpenSpec CLI 1.6.0 核查规范。

```powershell
openspec.cmd doctor
openspec.cmd status --change rebuild-offline-panorama-platform
openspec.cmd validate --all --strict --json
git diff --check
```

## 文件保管

| 位置 | 内容与处理 |
| --- | --- |
| `samples/`、`tmp/flows/` | 本机素材配置和演练中间文件。只提交素材说明，不提交照片、点位或截图 |
| `dist/release/`、`dist/windows/` | 当前发行包和已解压程序。打包只生成程序，练习包及图解按需另制 |
| `dist/preview/`、`dist/replay/` | [本机试用页](samples/README.md#view-lab)、[图解](help/guide.html)配套演练和历史回放。含照片或点位的产物仅在本机使用 |

正式项目和作答请另存工作目录并备份。更换程序时保留原项目、配套任务包和恢复副本。旧版程序可能无法读取新记录，回退时使用对应备份。研究用 JSON 和 CSV 也可能包含个人作答，请保存在仓库外。

新发单房包声明 `policy-1`，请配套更新双端。回收时逐项核对用途、目标、说明、辅助和层高权限、深度素材标识及返工来源。旧包重发保留原能力，旧单房回件只能按标识和原清单核验。多空间包继续使用 `spaces-1`。
