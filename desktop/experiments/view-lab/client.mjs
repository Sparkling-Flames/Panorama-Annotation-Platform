import { fit, project, wrap, largestShift } from "../../src/geometry/index.ts";
import { paint } from "../../src/editor/lens.ts";
import { medianHeight } from "../../src/geometry/level.ts";
import { sampleWall } from "../../src/editor/projections.ts";
import { lens, canLevel, level } from "./view.mjs";

const $ = (id) => document.getElementById(id);
const view = $("view"),
  strip = $("strip");
const ctx = view.getContext("2d"),
  map = strip.getContext("2d", { willReadFrequently: true });
const clamp = (x, l, h) => Math.max(l, Math.min(x, h));
let scene, img, rgba, depth, result, stage, u, v, drag, frame, probe, queued;
const w = 1024,
  h = 512;
strip.width = w;
strip.height = h;
function distance(i) {
  const d = depth[2 * i] + 256 * depth[2 * i + 1];
  return d && d !== 65535 ? d / 512 : null;
}
function position(e, canvas) {
  const b = canvas.getBoundingClientRect();
  return {
    x: ((e.clientX - b.left) * canvas.width) / b.width,
    y: ((e.clientY - b.top) * canvas.height) / b.height,
  };
}
function aim(p) {
  u = wrap(p.u);
  v = clamp(p.v, 0.05, 0.95);
  probe = null;
  draw();
}
function home() {
  $("fov").value = 98;
  $("corners").value = "";
  aim({ u: [0.415, 0.68, 0.75, 0.82][$("samples").selectedIndex], v: 0.48 });
}
function update() {
  const adopted = stage === 2;
  const enabled = canLevel(result, adopted);
  $("flat").disabled = !enabled;
  if (!enabled) $("flat").checked = false;
  $("height").disabled = !$("flat").checked;
  $("preview").disabled = adopted;
  $("preview").textContent = stage === 1 ? "返回原稿" : "预览规整";
  $("adopt").disabled = !adopted && !(stage === 1 && result?.ok);
  $("adopt").textContent = adopted ? "撤销规整" : "采用到试画";
  if (scene.ring) {
    const n = scene.ring.pairs.length;
    $("summary").textContent =
      stage === 0
        ? n + " 个墙角 · 尚未规整。先预览并采用整圈结果。"
        : !result.ok
          ? "未调整 · " + result.issues[0].zh
          : (adopted ? "试画已采用" : "预览中 · 尚未采用") +
            " · " +
            result.moves.length +
            " 个角移动，最大 " +
            Math.max(
              ...result.ring.pairs.map((p, i) => largestShift(scene.ring.pairs[i], p, w).px),
            ).toFixed(2) +
            " px";
  }
  draw();
}
async function load() {
  const current = scenes[$("samples").selectedIndex],
    photo = new Image();
  photo.src = current.photo;
  await photo.decode();
  if (current !== scenes[$("samples").selectedIndex]) return;
  scene = current;
  img = photo;
  map.drawImage(img, 0, 0, w, h);
  rgba = map.getImageData(0, 0, w, h).data;
  depth = scene.depth && Uint8Array.from(atob(scene.depth), (x) => x.charCodeAt(0));
  $("geometry").hidden = $("layer").hidden = !!depth;
  $("depthPanel").hidden = !depth;
  $("source").textContent = depth
    ? "Stanford 2D-3D-S · Area 1 / Office 6"
    : "Matterport3D · " + scene.name + " · 无深度";
  $("note").textContent = depth
    ? "独立 RGB-D 样本 · " + scene.name + " · 同步抽样至 1024 × 512，单位为米。"
    : "W002 历史手工稿的本机副本 · 规整和调高仅供观察。切换样例或刷新页面会清除试画。";
  stage = 0;
  result = undefined;
  drag = null;
  $("heat").checked = false;
  $("lines").checked = true;
  $("corners").replaceChildren(new Option("自由转向", ""));
  scene.ring?.pairs.forEach((_, i) => $("corners").add(new Option("角 " + (i + 1), i)));
  home();
  update();
}
function draw() {
  if (!queued) queued = requestAnimationFrame(render);
}
function render() {
  queued = null;
  if (!img) return;
  const W = (view.width = drag
    ? 620
    : clamp(Math.round(view.clientWidth * devicePixelRatio), 700, 1450));
  const H = (view.height = Math.round(W / 1.85));
  frame = lens(W, H, u, v, +$("fov").value);
  $("angle").textContent = $("fov").value + "°";
  $("angles").textContent =
    "方位 " + ((u - 0.5) * 360).toFixed(1) + "°　俯仰 " + ((0.5 - v) * 180).toFixed(1) + "°";
  paint(ctx, frame, rgba, w, h, depth && $("heat").checked ? +$("alpha").value : 0, distance);
  map.drawImage(img, 0, 0, w, h);
  map.fillStyle = "#07163044";
  map.fillRect(0, 0, w, h);
  map.fillStyle = "white";
  for (let x = 0; x <= W; x += 2)
    for (const y of [0, H]) {
      const p = frame.uv(x, y);
      map.fillRect(p.u * w, p.v * h, 4, 4);
    }
  for (let y = 0; y <= H; y += 2)
    for (const x of [0, W]) {
      const p = frame.uv(x, y);
      map.fillRect(p.u * w, p.v * h, 4, 4);
    }
  if (!depth) geometry();
  else $("legend").textContent = "16 位全景深度";
  const p = probe ?? { u, v },
    x = Math.floor(p.u * w),
    y = clamp(Math.floor(p.v * h), 0, h - 1);
  const m = depth && distance(y * w + x);
  $("pixel").textContent =
    (probe ? "选点" : "中心") +
    "　" +
    x +
    ", " +
    y +
    " px" +
    (depth ? (m ? "　" + m.toFixed(2) + " m" : "　无有效深度") : "");
  const at = frame.screen(p);
  if (at) {
    ctx.beginPath();
    ctx.arc(at.x, at.y, 6, 0, Math.PI * 2);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#10203a";
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "white";
    ctx.stroke();
  }
}
function outline(ring, color, dashed) {
  const points = ring.pairs.map(project);
  ctx.lineWidth = view.width / 540;
  ctx.strokeStyle = color;
  ctx.setLineDash(dashed ? [7, 5] : []);
  ctx.beginPath();
  function path(uvs) {
    let start = true;
    for (const p of uvs) {
      const t = frame.screen(p);
      if (!t) {
        start = true;
        continue;
      }
      if (start) ctx.moveTo(t.x, t.y);
      else ctx.lineTo(t.x, t.y);
      start = false;
    }
  }
  for (const [i, p] of ring.pairs.entries()) {
    const { top, bottom } = sampleWall({ a: points[i], b: points[(i + 1) % points.length] });
    path(top);
    path(bottom);
    path([p.top, p.bottom]);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  if (!dashed) {
    for (const [i, p] of ring.pairs.entries()) {
      const a = frame.screen(p.top);
      if (a) {
        ctx.fillStyle = "#0d2447";
        ctx.beginPath();
        ctx.arc(a.x, a.y - 14, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "white";
        ctx.font = "bold 13px Arial";
        ctx.textAlign = "center";
        ctx.fillText(i + 1, a.x, a.y - 10);
      }
    }
  }
}
function geometry() {
  const fitted = stage > 0 && result?.ok;
  const base = fitted ? result.ring : scene.ring;
  const flat = canLevel(result, stage === 2) && $("flat").checked;
  const height = +$("height").value;
  const active = flat ? level(base, height) : base;
  const shifts = base.pairs.map((p, i) => Math.abs(active.pairs[i].top.v - p.top.v) * h);
  const max = Math.max(...shifts);
  $("readout").textContent = flat ? height.toFixed(3) : "逐角原高";
  $("change").textContent = flat
    ? "角 " + (shifts.indexOf(max) + 1) + " 的墙顶移动最多，" + max.toFixed(1) + " px。墙脚不动。"
    : $("flat").disabled
      ? "采用整圈曼哈顿结果后解锁。"
      : "勾选后从各角高度的中位数开始，可拖动微调。";
  $("legend").textContent = !$("lines").checked
    ? "轮廓已隐藏"
    : flat
      ? "蓝虚线 · 规整稿　橙线 · 统一层高"
      : fitted
        ? "蓝虚线 · 原稿　橙线 · 规整稿"
        : "蓝线 · 原稿";
  if (!$("lines").checked) return;
  if (fitted) outline(flat ? base : scene.ring, "#55caff", true);
  outline(active, fitted ? "#ffc255" : "#58d5ff", false);
}
$("preview").onclick = () => {
  if (stage === 0) {
    result = fit(scene.ring, { method: "straighten" });
    stage = 1;
    if (result.ok) {
      $("height").value = medianHeight(result.ring);
    }
  } else stage = 0;
  update();
};
$("adopt").onclick = () => {
  stage = stage === 2 ? 0 : 2;
  update();
};
$("home").onclick = home;
$("samples").onchange = load;
$("corners").onchange = (e) => {
  if (e.target.value === "") return;
  const { top, bottom } = scene.ring.pairs[e.target.value];
  aim({ u: top.u, v: (top.v + bottom.v) / 2 });
};
for (const id of ["flat", "height", "fov", "lines", "heat", "alpha"]) $(id).oninput = update;
strip.onclick = (e) => {
  const p = position(e, strip);
  $("corners").value = "";
  aim({ u: p.x / w, v: p.y / h });
};
view.onpointerdown = (e) => {
  view.setPointerCapture(e.pointerId);
  drag = { x: e.clientX, y: e.clientY, u, v };
};
view.onpointermove = (e) => {
  if (!drag) return;
  const scale = $("fov").value / 360 / view.clientWidth;
  aim({ u: drag.u - (e.clientX - drag.x) * scale, v: drag.v - (e.clientY - drag.y) * 2 * scale });
  $("corners").value = "";
};
view.onpointerup = (e) => {
  if (drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 3) {
    const p = position(e, view);
    probe = frame.uv(p.x, p.y);
  }
  drag = null;
  draw();
};
view.onpointercancel = () => {
  drag = null;
  draw();
};
view.onwheel = (e) => {
  e.preventDefault();
  $("fov").value = +$("fov").value + Math.sign(e.deltaY) * 4;
  draw();
};
new ResizeObserver(draw).observe(view);
["01　十角房间", "02　八角房间", "03　斜墙保护", "04　深度参考"]
  .slice(0, scenes.length)
  .forEach((name, i) => $("samples").add(new Option(name, i)));
load();
