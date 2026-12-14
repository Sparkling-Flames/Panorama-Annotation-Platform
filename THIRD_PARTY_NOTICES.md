# 第三方代码和素材清单

## Windows 免安装版

两端的 `PanoLayout-LICENSE.txt` 是仓库根目录的 [MIT 许可](LICENSE)副本，适用于 PanoLayout 自有软件。分发时请一并保留。

`PanoProject` 与 `PanoLabel` 都包含 Electron 运行时、各自的界面和文件处理代码。将程序目录整体分发，保留根目录的 `LICENSE`、`LICENSES.chromium.html` 和 `THIRD-PARTY.txt`。各包的精确来源与版本以 [desktop/package-lock.json](desktop/package-lock.json) 中的 npm 发布记录为准。

| 来源和锁定版本 | 用途与分发范围 | 发行目录内的声明 |
| --- | --- | --- |
| Electron 45.7.0，Windows x64 | 自带运行时，两个入口分别设置程序图标和版本信息。排除 Electron 示例程序 | `LICENSE`（MIT）与 `LICENSES.chromium.html` |
| React、React DOM 19.2.8，Scheduler 0.27.0 | 界面渲染和更新 | `THIRD-PARTY.txt`，MIT |
| Three.js 0.185.1 | 全景纹理、房间三维预览和 OrbitControls 视图操作 | `THIRD-PARTY.txt`，MIT |
| Lucide React 1.90.0 | 工具栏和状态图标 | `THIRD-PARTY.txt`，ISC，含 Feather 派生图标的 MIT 声明 |
| fflate 0.8.4、pngjs 7.0.0 | 任务包和 PNG 图像处理 | `THIRD-PARTY.txt`，MIT |
| jpeg-js 0.4.4 | JPEG 解码，包入口同时引用 `lib/decoder.js` 和 `lib/encoder.js` | `THIRD-PARTY.txt`，包级 BSD-3-Clause、notmasteryet 解码器 Apache 2.0 条款、Adobe 编码器声明 |

[打包脚本](desktop/scripts/package.mjs)按清单选取运行时和编译产物。[声明生成器](desktop/scripts/distribution.mjs)读取依赖的许可证原文及 JPEG 两个上游文件的版权说明。Apache 2.0 通用条款及附录取自锁定的构建依赖 `detect-libc` 的 `LICENSE`，该依赖的代码不随应用分发。

## 练习与验收素材

两份程序 ZIP 和源码不含练习照片。可选练习包由使用者提供本地图片，另行生成。本机基础练习使用三张 Matterport3D 全景，多空间练习另用两张。练习包不预填答案。历史手绘作答另用于本机回放，详见[回放记录](openspec/changes/rebuild-offline-panorama-platform/evidence/windows-spaces.md)。含原图的练习包、项目文件、图解和回放材料只留在本机。分发前请确认所选图片的使用范围。另见[本地素材说明](desktop/samples/README.md)。

## 历史研究工具

平台不复制、打包或运行 Label Studio、HOHONET 及其用户脚本代码。

| 来源 | 本次用途 | 复制/分发状态 | 许可证结论 |
| --- | --- | --- | --- |
| `HOHONET/tools/label_studio/label_studio_view_config.xml` | 只读核对 Difficulty、Model Issue 的现行字段与稳定代码 | 未复制 | 邻近目录未发现可覆盖该文件的许可证；不得复制或分发 |
| `HOHONET/tools/label_studio/label_studio_view_config_manual.xml` | 只读核对 Manual 模式不包含 Model Issue | 未复制 | 同上 |
| `HOHONET/tools/label_studio/localized/en/label_studio_view_config_en.xml` | 只读核对中英文语义对应 | 未复制 | 同上 |
| `HOHONET/tools/label_studio/localized/en/label_studio_view_config_manual_en.xml` | 只读核对 Manual 英文语义 | 未复制 | 同上 |

旧 Web 平台在 OpenSpec 和自身版本化 MetaSchema 中独立保存已确认的领域代码与文案，不读取上述文件，也不兼容 Label Studio XML 数据形状。未来若要复用任何第三方实现，必须先逐文件记录来源提交、许可证、必要声明和最小复制范围，再修改本清单。
