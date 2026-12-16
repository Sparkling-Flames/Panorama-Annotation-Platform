# 本机练习图与实景验收

构建两个程序只需 `npm.cmd run package`。以下步骤只用于另制本机练习包、验证真实图片和生成带图指南。请用有权使用的 2:1 全景。原图、文件名、点位和界面截图不随源码公开，也不会打进两份程序 ZIP。

## 基础练习

在 `desktop/samples/local.json` 写入三个场景，或将 `PANO_SCENES` 指向自己的 JSON 文件。路径可用绝对路径，或相对于 `desktop/`。仅制基础练习包时填写 `image` 即可。下面给出字段示意，实景验收需补入按图片量取的点位。

```json
{
  "room": { "image": "samples/room.png", "points": [] },
  "oblique": { "image": "samples/oblique.png", "points": [] },
  "alcove": { "image": "samples/alcove.png", "points": [] }
}
```

每个墙角写作 `[x, 上端y, 下端y]`，按画图顺序排列。以左上角为原点，将全景等比换算至 1024 × 512。基础收发演练的第一角从上向下拖画，其余角分两次点击，下端向右偏一个单位，以核对两种输入能否原样读回。点位只用于驱动测试，练习包里没有预填答案。

| 顺序          | 选图与点位                                                       | 这次的本机试标                                     |
| ------------- | ---------------------------------------------------------------- | -------------------------------------------------- |
| 1 · `room`    | 适合整圈规整的常规房间，至少四角                                 | 木地板房间，四角，练习手工与辅助、纹理、恢复和返工 |
| 2 · `oblique` | 锁住斜墙 5–6，以 2–3 为基准。选 1–2 至 3–4 应超限，改选 11–1 至 2–3 可预览 | 十一角的连通客厅，石砌壁炉斜墙                     |
| 3 · `alcove`  | 规整后应保留第 2–3 角间的短墙和凹口                              | 六角浴室，门边短墙与淋浴区                         |

墙号对应[斜墙与短墙实景脚本](../tests/structure.test.mjs)的点序。更换示例时需同步检查点序和基准墙。

## 多空间练习

另建 `desktop/samples/spaces.local.json`，或将 `PANO_SPACES` 指向自己的 JSON 文件。制包只读取 `image` 和 `targets`。按顺序给门洞两侧和三个候选范围各取一个名字，并在图内选一个便于辨认的位置。`anchor` 是位置提示，左上角为原点，`u` 为横坐标除以图宽，`v` 为纵坐标除以图高。以下数字只示意格式，换图时请重新定位。

```json
{
  "doorway": {
    "image": "samples/doorway.png",
    "targets": [
      { "label": "门内房间", "anchor": { "u": 0.21, "v": 0.41 } },
      { "label": "门外房间", "anchor": { "u": 0.76, "v": 0.52 } }
    ],
    "a": [],
    "b": []
  },
  "candidate": {
    "image": "samples/scopes.png",
    "targets": [
      { "label": "主区", "anchor": { "u": 0.15, "v": 0.48 } },
      { "label": "主区和入口", "anchor": { "u": 0.42, "v": 0.55 } },
      { "label": "含过道的范围", "anchor": { "u": 0.81, "v": 0.51 } }
    ],
    "a": [],
    "b": [],
    "c": []
  }
}
```

跑实景验收时，按顺序将 A、B、C 的点位填到 `a`、`b`、`c`，单位与基础练习相同。门洞的每圈前两角分别对应这一侧封口的两端，上端取房间墙顶。脚本用“推测”演练封口，候选范围脚本用三个独立闭环。这些点位仅驱动操作，练习者从空白开始。

本轮使用本机 Matterport3D 的全景，分辨率 2048 × 1024，遮挡处由人工估计。脚本作答用于验证功能，不能据此评估重建准确度。换图后请按实际房间形状调整点位和图解文字。

## 生成与验收

在 `desktop/` 下执行下列命令。

```powershell
npm.cmd run release
$env:PANO_CAPTURE = '1'
npm.cmd run test:release
npm.cmd run guide
Remove-Item Env:PANO_CAPTURE
```

`release` 先生成两个程序 ZIP，再用上面两份配置生成独立的练习 ZIP。已有程序时，可按需单独运行下表中的命令，各自只需一份配置。

| 命令                         | 练习 ZIP                 | 项目与任务                                                    |
| ---------------------------- | ------------------------ | ------------------------------------------------------------- |
| `npm.cmd run example`        | `PanoExample-<版本>.zip` | `Example.panoproj`，同三张图的可选规整 DEMO-A 和纯手工 DEMO-M |
| `npm.cmd run example:spaces` | `PanoSpaces-<版本>.zip`  | `Spaces.panoproj`，门洞双室 DEMO-D 和同图三候选 DEMO-C        |

项目和个人包各自带图，解压后可离开源图目录使用。每次制包都会创建新项目，旧结果请交回同次制包的项目。

`test:release` 按 `PANO_APP_DIR`、`dist/windows/`、`dist/windows-<版本>/` 的顺序查找程序。验收已交付文件时，可把 `PANO_APP_DIR` 设为两个程序 ZIP 解压后的共同父目录，将 `PANO_EXAMPLE_ZIP` 设为配套基础练习 ZIP 的完整路径。多空间验收从项目界面重新制包，独立检验目标命名和定位。截图保存在 `tmp/flows/`。核对内容后再生成 `dist/release/先看这里.html`，图解内嵌截图，仅供本机查看。

[多人复核演练](../README.md#选择验证范围)中的两条三人流程使用普通实图，六人混合流程自行生成校准图。没有本机素材时，构建后运行 `node tests/run.mjs --ci` 即可检查双端启动、素材库与六人流程。历史回放单独读取本机项目，无需将项目放进练习包。

设置 `PANO_CAPTURE` 后，还会从独立的测试目录中取出已关闭的脚本演练项目及一组任务和恢复副本。`guide` 将它们放在 `dist/preview/<版本>/`，保留已有同名工作文件。练习截图只在当前构建所用图片和点位下有效，更换素材后应使用新的空目录生成整组演示。详见[演练说明](../help/walkthrough.txt)。标注程序、项目程序和两份空白练习包均不读取此目录。

<a id="view-lab"></a>

## 本机透视与层高试用（可选）

在 `desktop/` 运行。此页仅用于对照试画，日常标注和自动化测试均无需生成。第一项参数为含脚本指定三份手工稿的历史回放项目，第二项可省略。若提供 Stanford 2D-3D-S 全景 RGB，需有同一视点的相邻 `depth/` 文件。样本清单见[生成脚本](../experiments/view-lab/build.mjs)。

```powershell
node --test experiments/view-lab/view.test.mjs
node experiments/view-lab/build.mjs "路径\历史复核与原始GT.panoproj" "路径\pano\rgb\同一视点_frame_equirectangular_domain_rgb.png"
Invoke-Item -LiteralPath .\dist\preview\view-lab\index.html
```

点击全景或选角转向，滚轮缩放，点击透视图读原图坐标。前两张依次点“预览规整”“采用到试画”，勾选“预览水平顶面”后拖动滑块。取消勾选恢复逐角高度，撤销规整后重新锁定。第三张用于观察受阻。可选第四张单独查看距离与着色。

生成时以只读方式打开项目。输出 HTML 内嵌照片和匿名代号对应的点位，仅供本机使用，勿提交或随程序分发。刷新或切图清除试画，删除生成的 HTML 即可清理副本。
