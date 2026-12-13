# PanoLayout · 全景房间布局标注与复核

Windows x64 离线程序。负责人分发个人任务包，标注者在本机作答，完成后交回结果文件。无需账户、云服务或本地 HTTP 服务。

## 第一次使用

当前程序为 **1.7.0**。在本机 `desktop/dist/release/` 找到相应的 ZIP，选择“全部解压”，保留整个目录。源码仓库不含发行包，开发者请看[构建、代码入口与验证](desktop/README.md)。

| 角色 | 打开程序 | 操作顺序 |
| --- | --- | --- |
| [负责人](desktop/help/project.txt) | `PanoProject.exe` | 创建并保留 `.panoproj` → 导入 2:1 全景 → 按人制包 → 导入回件 → 复核与导出 |
| [标注者](desktop/help/worker.txt) | `PanoLabel.exe` | 打开自己的 `.panotask` → 逐项作答并定稿 → 导出 `.panoresult` 交回 |

只需给每位标注者发标注端 ZIP 和本人的任务包。`.panowork` 是本机进度，`.panobackup` 是恢复副本，恢复时还需要原任务包。程序未签名，请核实来源。升级前备份项目和进度，发放与回收使用同版程序。正式分发前请用两台目标电脑试收发。

**版本兼容**　1.7.0 新发的辅助门洞双室包需要同步更新两端。原任务包保留原有能力。整圈拉直记录从 1.3.0 起支持，放弃建议也保留展示记录。

## 常用操作

- **按图对照**　从素材卡片打开。金色虚线是图片的原始 GT，蓝色是选定任务的共识，点右侧个人回件叠加粉色轮廓。切换共识任务可继续对照同一份个人稿。用“按住看原图”暂时隐藏标记。GT 由项目端单独导入，格式见[项目端说明](desktop/help/project.txt)。导入前备份，含 GT 的项目需 1.5.0 或更高兼容版本。
- **查一份原答**　选中个人稿后，画面下方说明这份稿件是否纳入共识。点“查看原答”核对该版本，或进“多人复核”查逐角依据。返回时保留搜索、目标、个人稿、图层和缩放。两个入口默认按合格首稿人数排列同图任务，手动选择的少数组也能单独复核。
- **历史回放**　旧回放记录可查阅和导出，不能重发或退回修订。同一项目可手动选人、选图另发新任务。当前版本不提供 Label Studio 导入或智能任务分配。
- **质量复核**　按图片或人员查看。先筛“移除一人有变化”，再点某份首稿，用其余同伴重算的共识做对照。可切回全组、叠加原始 GT、回看原答。底面 IoU 描述个人与同伴轮廓的重叠程度。缺少 3 名合格同伴或同伴未成环时留空。报告导出覆盖整个项目，筛选不改变正式共识。
- **特殊情况**　标注端普通任务中的 OOS 与门洞分别预留，均未开放。已分配的门洞双室任务仍按原流程完成。
- **标注方式**　按图对照和发放与回收均可筛选纯手工、半自动（模型预标注）和手工＋工具。手工＋工具指新平台允许使用辅助，具体是否看过、采用过建议另列。历史 OOS 不推测标注方式。个人稿筛选不改变选中的共识任务。

- **最近项目和存储管理**　管理端首页可继续最近六个项目。右上角可设置默认目录，打开项目后可查看文件用量。每次项目内容变化后自动备份，按当前数据目录和项目文件保留最近五份。可另存恢复，也可在首页直接选择 `.panosnapshot` 恢复。换目录不搬文件，手工备份不参与轮换。
- **三维对照**　预览曼哈顿建议时切到 3D，可在同一视角比较原稿、修正后和叠加。最后一次编辑仍为采用建议时，重开也能查看前后变化。

- **画角和改序**　从墙顶拖到墙脚可画一条竖线。分两次点选时，开启“锁定 X”使上下点同列，局部放大跟随上点所在列。选“选择”后拖动照片里的角号来微调上点。拖动底部角号或指定最终序号来改序。一次 Ctrl+Z 可撤销整次改序。
- **整圈拉直**　允许辅助时，点“闭合并预览整圈”或“整圈拉直预览”。橙色虚线显示建议，右侧按位移排序，可点编号核对原图或查看逐墙偏差。俯视图可按主轴摆正或切回相机方向。点“采用建议”才移动角点，Ctrl+Z 恢复原稿。首尾闭合单独撤销。锁定真实斜墙后再预览，辅助不会增删角。
- **小幅和局部调整**　在“曼哈顿规整”中点“查看建议”。“小幅优先”先试整圈，超限时再试相邻两墙。可保留指定角，或用“只调角”靠近刻度松手对齐。Alt 可跳过直角吸附。
- **门洞和候选范围**　分配时标明各目标的位置。多个候选范围允许重叠。门洞两室各自闭合和定稿，各选一条“可见”或“推测”的封口。用“联看两室”核对对应端点、夹角和错位。新发辅助包可先定稿一侧，再按该室主轴预览另一侧。两侧的封口端点都保留，建议可在 3D 查看并撤销。
- **短墙复核**　在“多人复核”里选同图、同条件、同目标的独立首稿。三人起可查逐角证据。点两角对比谁画了两端、谁直接画了这段墙，点落选角追溯原始上下点。专家参考副本与个人作答分开保存。

[基础练习](desktop/help/example.txt)和[多空间练习](desktop/help/spaces.txt)从空白开始。已有脚本作答的[演练项目](desktop/help/walkthrough.txt)只供熟悉操作。练习结果须交回同次制包的项目。图片、作答和含截图的图解都留在本机，详见[本机素材](desktop/samples/README.md)与[第三方清单](THIRD_PARTY_NOTICES.md)。

本机保留的 1.2.1 练习 ZIP 和 `先看这里.html` 在 `desktop/dist/previous-1.2.1/`，配套项目和恢复副本在 `desktop/dist/preview/1.2.1/`。历史练习截图不含 1.3.0 的画布新控件。

## 需求、设计与验收

| 想了解的内容 | OpenSpec 工件 |
| --- | --- |
| 产品范围与各阶段交付 | [离线版提案](openspec/changes/rebuild-offline-panorama-platform/proposal.md) |
| 一张图片怎样分发、恢复和交回 | [个人任务包](openspec/changes/rebuild-offline-panorama-platform/specs/offline-task-exchange/spec.md) · [本机记录与回收](openspec/changes/rebuild-offline-panorama-platform/specs/local-work-records/spec.md) |
| 怎样画墙角并预览规整 | [标注工作区](openspec/changes/rebuild-offline-panorama-platform/specs/panorama-layout-editing/spec.md) · [曼哈顿辅助](openspec/changes/rebuild-offline-panorama-platform/specs/manhattan-assistance/spec.md) |
| 专家怎样核实短墙和门洞目标 | [逐角复核](openspec/changes/rebuild-offline-panorama-platform/specs/structural-review/spec.md) · [门洞分房](openspec/changes/rebuild-offline-panorama-platform/specs/doorway-targets/spec.md) |
| Stage 7 手工＋工具的联合求解 | [独立研究原型与复算入口](desktop/experiments/assisted-layout/README.md) · [初验规范](openspec/changes/assisted-layout-consensus/specs/assisted-layout-evaluation/spec.md) |
| 旧实现取舍、文件格式、几何与共识算法 | [设计与迁移](openspec/changes/rebuild-offline-panorama-platform/design.md) |
| 分阶段实施范围和验收证据 | [任务清单](openspec/changes/rebuild-offline-panorama-platform/tasks.md) |

离线版变更已确认。可查阅[首版记录](openspec/changes/rebuild-offline-panorama-platform/evidence/windows-v1.md)和[多空间、规整与回放记录](openspec/changes/rebuild-offline-panorama-platform/evidence/windows-spaces.md)。两台独立断网设备试标、真实多人复核和整体验收仍待完成，之后再同步规范并归档。协作规则见 [AGENTS.md](AGENTS.md)。

## 暂停的 Web 平台

[旧 Web 方案](openspec/changes/build-panorama-annotation-platform-v1/proposal.md)与 `annotation-workspace-informational-3d` 均未验收。旧端代码、测试和部署记录保留在原路径，离线程序不依赖它们。

| 历史资料 | 位置 |
| --- | --- |
| 浏览器界面、服务端与端到端测试 | [frontend](frontend/) · [backend](backend/) · [e2e](e2e/) |
| Python 依赖与服务运行 | [锁文件](backend/requirements/README.md) · [后台进程](worker/README.md) · [部署与回滚](deploy/README.md) |
| 旧版需求与测试的对应关系 | [测试追踪](tests/traceability/README.md) · [校验脚本](scripts/validate_openspec_traceability.py) |
