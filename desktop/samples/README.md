# 本机练习图与实景验收

构建两个程序只需 `npm.cmd run package`。以下步骤只用于另制本机练习包、验证真实图片和生成带图指南。请用有权使用的 2:1 全景。原图、文件名、点位和界面截图不随源码公开，也不会打进两份程序 ZIP。

在 `desktop/samples/local.json` 写入三个场景，或将 `PANO_SCENES` 指向自己的 JSON 文件。路径可用绝对路径，或相对于 `desktop/`。仅制练习包时填写 `image` 即可。下面给出字段示意，实景验收需补入按图片量取的点位。

```json
{
  "room":    { "image": "samples/room.png",    "points": [] },
  "oblique": { "image": "samples/oblique.png", "points": [] },
  "alcove":  { "image": "samples/alcove.png",  "points": [] }
}
```

每个墙角写作 `[x, 上端y, 下端y]`，按画图顺序排列。以左上角为原点，将全景等比换算至 1024 × 512。测试在下端向右偏移一个单位，用来核实两次独立点击能否原样读回。点位只用于驱动测试，练习包里没有预填答案。

| 顺序 | 选图与点位 | 这次的本机试标 |
| --- | --- | --- |
| 1 · `room` | 适合整圈规整的常规房间，至少四角 | 木地板房间，四角，练习手工与辅助、纹理、恢复和返工 |
| 2 · `oblique` | 整圈规整会损坏轮廓。第 5–6 角为斜墙，锁住后可依据 2–3 规整前三段 | 十一角的连通客厅，石砌壁炉斜墙 |
| 3 · `alcove` | 规整后应保留第 2–3 角间的短墙和凹口 | 六角浴室，门边短墙与淋浴区 |

本轮三张图均取自本机 Matterport3D，分辨率 2048 × 1024，遮挡处由人工估计。未读取已有标注作为答案，不能据此评估重建准确度。换图后请按实际房间形状调整点位和图解文字。

在 `desktop/` 下执行下列命令。

```powershell
npm.cmd run release
$env:PANO_CAPTURE = '1'
npm.cmd run test:release
npm.cmd run guide
Remove-Item Env:PANO_CAPTURE
```

`release` 先生成两个程序 ZIP，再生成独立练习 ZIP。已有程序时可单独执行 `npm.cmd run example`。两种练习包都使用相同的三张图，首次打开从空白开始。项目文件和个人包各自带图，解压后可离开源图目录使用。

`test:release` 默认启动 `dist/windows/` 内的程序。验收已交付文件时，可把 `PANO_APP_DIR` 设为两个程序 ZIP 解压后的共同父目录，将 `PANO_EXAMPLE_ZIP` 设为配套练习 ZIP 的完整路径。截图保存在 `tmp/flows/`。请在核对内容后再生成 `dist/release/先看这里.html`，图解内嵌截图，仅供本机查看。
