# PanoLayout · 全景房间布局标注与复核

PanoLayout 是一款 Windows 离线工具，用于在 360° 室内全景图上绘制房间轮廓、比较多人标注并保存专家定稿。无需账号或服务器，任务和结果通过文件传递。

在照片上从墙顶拖到墙脚，就能标出一个墙角。画完后，可以在俯视图和三维视图里检查轮廓。如果有人画出了柜边的一段短墙，有人把它连成了直线，复核者可以点选这段墙，逐份查看原始落点和支持人数。

## 下载

[Windows x64 免安装版 v1.0.0](https://github.com/jw-Zhang04/Panorama-Annotation-Platform/releases/tag/v1.0.0) · 应用内版本 1.11.0

| 程序 | 用途 | 使用说明 |
| --- | --- | --- |
| <img src="desktop/src/ui/icons/PanoLabel.svg" width="36" alt=""> [下载标注端](https://github.com/jw-Zhang04/Panorama-Annotation-Platform/releases/download/v1.0.0/PanoLabel-1.11.0-win-x64.zip) | 领取个人任务，绘制墙角，交回结果 | [PanoLabel.exe](desktop/help/worker.txt) |
| <img src="desktop/src/ui/icons/PanoProject.svg" width="36" alt=""> [下载管理端](https://github.com/jw-Zhang04/Panorama-Annotation-Platform/releases/download/v1.0.0/PanoProject-1.11.0-win-x64.zip) | 分发任务，对照原图、个人稿与共识，复核定稿 | [PanoProject.exe](desktop/help/project.txt) |

程序未签名。请从发布页下载，全部解压后保留完整目录。自己体验全流程请下载两端。升级前备份项目和进度，两端使用同一版本。

## 第一次使用

1. **创建任务**　在管理端新建 `.panoproj` 项目，导入一张 2:1 室内全景图。给每人导出独立的 `.panotask` 任务包。项目文件由负责人保管。
2. **绘制轮廓**　在标注端打开个人任务包，沿房间轮廓依次标出墙角，闭合后检查三维效果。定稿后导出 `.panoresult` 文件交给负责人。
3. **按图复核**　在管理端打开原项目并导入结果。单份结果可以直接查看。同图、同条件、同目标有至少三份合格的独立首稿时，可在「多人复核」查看逐角支持情况。

本机进度保存在 `.panowork`，恢复 `.panobackup` 副本还需要原任务包。旧任务保持原有辅助权限。正式分发前建议先用两台目标电脑试收发。

## 标注与复核

- **精修墙角**　放大透视图核对细节，输入原图像素坐标微调。开启「锁定 X」可让上下点保持同列。角点顺序可以手动调整。
- **检查规整效果**　任务允许时，可预览局部或整圈曼哈顿规整。对照原稿和三维效果后再采用，保留点数与点序。采用合格的整圈建议后，可拖动一个墙顶统一层高，遇到斜顶或错层可跳过。
- **区分空间范围**　同图可指定多个候选范围。普通任务可分别报告 OOS 或门洞交界。双室任务需分别闭合两侧房间，并标出门槛位置。
- **核对分歧**　按标注方式、角数或结构筛选个人稿，对照自行导入的参考布局和共识。复核者可采纳个人稿或共识，也可编辑副本，另存专家定稿并导出 JSON。

## 开发与许可

[本地构建与测试](desktop/README.md) · [离线版设计](openspec/changes/rebuild-offline-panorama-platform/design.md) · [任务包格式](openspec/changes/rebuild-offline-panorama-platform/specs/offline-task-exchange/spec.md) · [复核规则](openspec/changes/rebuild-offline-panorama-platform/specs/structural-review/spec.md)

桌面端代码位于 [desktop](desktop/)，可单独构建。早期 Web 版本已暂停开发。跨设备断网收发与真实团队整体验收仍待完成。

自有代码和配套软件文档采用 [MIT](LICENSE) 许可，版权归 Jiawei Zhang。全景照片、标注结果及其他外部素材不在授权范围内。[第三方组件](THIRD_PARTY_NOTICES.md)沿用各自许可。
