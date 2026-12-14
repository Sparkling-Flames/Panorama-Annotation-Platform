# 离线版开发指南

[使用与分发](../README.md) · [深度参考与数据兼容性](DEPTH.md) · [产品设计](../openspec/changes/rebuild-offline-panorama-platform/design.md) · [实施与验收](../openspec/changes/rebuild-offline-panorama-platform/tasks.md) · [素材与练习](samples/README.md)

## 本机启动

在 Windows x64 普通用户会话中使用 Node.js 24、npm 和系统 `tar.exe`。在仓库根目录进入 `desktop/`。这里有独立的依赖锁，仓库根目录的 npm 工作区只覆盖旧 Web 前端和端到端测试。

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

首次安装需要获取 Electron 运行时。以上步骤不读研究数据。`package` 生成两份 ZIP 和解压目录。手工调试时可在首次打包后用 `npm.cmd run build` 更新解压目录中的代码，再打开 `dist/windows/PanoLabel/PanoLabel.exe` 或 `dist/windows/PanoProject/PanoProject.exe`。分发前重新打包。

若常用解压目录正被占用，可在同一 PowerShell 会话中执行 `$env:PANO_APP_DIR = "dist/windows-1.11.0"` 再构建、打包和运行使用该目录的桌面演练。ZIP 仍写入 `dist/release/`。本机 1.11.0 使用该独立目录。

## 修改功能从哪里开始

透视用 [lens.ts](src/editor/lens.ts) 做双向投影和采样，[Perspective.tsx](src/editor/Perspective.tsx) 只处理视角、图层和拖动。层高由 [level.ts](src/geometry/level.ts) 从整圈结果重算，沿用现有建议历史。配对深度由 [depth.ts](src/media/depth.ts) 处理，只随明确授权的任务包发送。回件保存查看状态，不重复带回图片。

| 需求 | 主要入口 | 需要一起核对的边界 |
| --- | --- | --- |
| 标注操作、撤销、草稿 | [编辑器](src/editor/Editor.tsx) → [历史](src/core/history.ts) → [工作记录](src/core/work.ts) | [恢复校验](src/validation/drawing.ts)要能从两侧核对采纳步骤。手动编辑独立入栈 |
| 曼哈顿辅助 | [投影](src/geometry/projection.ts) · [建议与回放](src/geometry/fit.ts) · [几何检查](src/geometry/validation.ts) | 新请求走 `suggest`，回放走记录的 `fit`。保留角的数量、顺序、身份与原始端点 |
| 门洞、候选空间 | [空间关系](src/spaces.ts) · [封口对照](src/editor/projections.ts) · [主轴](src/geometry/axes.ts) · [校验](src/validation/spaces.ts) | 两室独立闭合。`door-axis-1` 允许引用同包对侧定稿的实体墙方向，引用随版本校验 |
| 制包、收件和选稿 | [发放](src/project/issue.ts) → [导入](src/project/receive.ts) → [冲突与选稿](src/project/rows.ts) → [导出](src/project/exports.ts) | [版本末端](src/revisions.ts)按父子关系判断。同号异稿需要按记录身份区分 |
| 按图对照 | [图片视图](src/evidence/ImageCompare.tsx) · [同图任务与比较](src/evidence/useComparison.ts) · [标注方式](src/project/method.ts) | 两个入口共用 `imageTargets` 和首稿资格规则。浏览状态只留在当前项目界面，查阅原答按 `recordId` 定位 |
| 复核与专家版本 | [回件界面](src/review/Review.tsx) · [证据界面](src/evidence/Study.tsx) · [共识](src/consensus/) · [决策](src/project/decisions.ts) | 独立稿、共识和专家副本分别保存。新增显示项不应改变选稿逻辑 |
| 质量复核 | [分组和同伴](src/project/targets.ts) · [逐人对照](src/quality/report.ts) · [底面交并比](src/geometry/floor.ts) · [分批计算与导出](src/quality/scan.ts) | 对同一任务的独立首稿逐人移除、重算。缓存绑定项目快照，`pano-quality-1` 仅供只读核查 |

[点位和轮廓](src/model.ts)以归一化全景坐标保存。向下拖画的上下点共用经度，独立点击则按跨接缝的短弧中点推算方位。以相机高度为一个单位，先用墙脚的俯角求水平距离，再用墙顶的仰角求高度。这里没有固定 1.6 米的尺度假设。

### 新增命令或字段

1. 先查[数据契约](src/contracts.ts)和对应的 [OpenSpec 规范](../openspec/changes/rebuild-offline-panorama-platform/specs/)。新增持久化字段时，核对读写校验、旧文件恢复及导出范围。
2. 界面从 [app](src/app/) 组装。通用窗口控件与[调用入口](src/ui/bridge.ts)在 `ui/`。功能组件不导入应用入口或 SQLite 模块。
3. 涉及文件时，从 [main](src/main/) 的角色入口追到相应的 `*Engine.ts`。[storage](src/storage/) 管项目和工作文件，[media](src/media/) 管图片与交换包。几何、版本选择和共识计算不需要 Electron。
4. [构建脚本](scripts/build.mjs)检查标注端有无误引项目端或旧 Web 模块。若移动入口，保留这项检查。

## 选择验证范围

先在已有测试中复现关键问题，改完后回跑相关路径。例如在 `desktop/` 中运行以下命令之一。

```powershell
node --test src/validation/validation.test.ts src/project/project.test.ts
node --test src/geometry/gentle.test.ts
node node_modules/vitest/vitest.mjs run --pool=threads src/editor/Editor.test.tsx
```

`npm.cmd test` 运行桌面端常规测试。发行包离线启动用 `npm.cmd run test:portable`。需要实图时按[素材说明](samples/README.md)准备本机配置，再按改动选用 [收发返工](tests/flow.test.mjs)、[斜墙与凹口](tests/structure.test.mjs)、[多空间](tests/spaces.test.mjs)或[多人复核演练](tests/group.test.mjs)。

在仓库根目录用 OpenSpec CLI 1.6.0 核查规范。

```powershell
openspec.cmd doctor
openspec.cmd status --change rebuild-offline-panorama-platform
openspec.cmd validate --all --strict --json
git diff --check
```

<a id="view-lab"></a>

## 本机透视与层高试用

在 `desktop/` 中用已安装依赖的开发环境运行。第一项参数为包含 W002 三份指定手工稿的历史回放项目，第二项可省略。若提供 Stanford 2D-3D-S 全景 RGB，需有同一视点的相邻 `depth/` 文件。样本清单见[生成脚本](experiments/view-lab/build.mjs)。

```powershell
node --test experiments/view-lab/view.test.mjs
node experiments/view-lab/build.mjs "路径\历史复核与原始GT.panoproj" "路径\pano\rgb\同一视点_frame_equirectangular_domain_rgb.png"
Invoke-Item -LiteralPath .\dist\preview\view-lab\index.html
```

点击全景或选角转向，滚轮缩放，点击透视图读原图坐标。前两张依次点“预览规整”“采用到试画”，勾选“预览水平顶面”后拖动滑块。取消勾选恢复逐角高度，撤销规整后重新锁定。第三张用于观察受阻。可选第四张单独查看距离与着色。

生成时以只读方式打开项目。输出 HTML 内嵌照片和匿名代号对应的点位，仅供本机使用，勿提交或随程序分发。刷新或切图清除试画，删除生成的 HTML 即可清理副本。

## 文件保管

| 位置 | 内容与处理 |
| --- | --- |
| `help/`、`scripts/`、`tests/` | 分发说明、构建脚本和发行检查。指南的源稿在 [guide.html](help/guide.html) |
| `samples/`、`tmp/flows/` | 本机素材配置和演练中间文件。只提交素材说明，不提交照片、点位或截图 |
| `dist/release/`、`dist/windows/` | 当前发行包和已解压程序。打包只生成程序，练习包及图解按需另制 |
| `dist/previous-<版本>/`、`dist/preview/<版本>/`、`dist/replay/<版本>/` | 本机保留的旧包、脚本演练和研究回放。按版本核对，避免把不同批次的任务、项目和备份混用 |

正式项目和作答请另存工作目录并备份。更换程序时保留原项目、配套任务包和恢复副本。旧版程序可能无法读取新记录，回退时使用对应备份。研究用 JSON 和 CSV 也可能包含个人作答，请保存在仓库外。
