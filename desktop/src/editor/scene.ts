import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Point3 } from "../geometry/index.ts";
import type { Selection } from "./editing.ts";
import type { Room } from "./projections.ts";

export type MaterialMode = "white" | "wire" | "texture";
type SceneData = { room: Room; proposal?: Room; mode: MaterialMode; selection: Selection | null };
export type Failure = "webgl" | "context" | "texture";

const at = (p: Point3, top: boolean) => new T.Vector3(p.x, top ? p.h : 0, p.z);
const accent = 0x55b3ff;
const highlight = 0xffb74d;

function textureSurface(texture: T.Texture, ceiling: boolean) {
  return new T.ShaderMaterial({
    side: T.DoubleSide,
    transparent: ceiling,
    depthWrite: !ceiling,
    uniforms: { panorama: { value: texture }, opacity: { value: ceiling ? 0.2 : 1 } },
    vertexShader: `
    varying vec3 world;
    void main() {
      world=(modelMatrix*vec4(position,1.0)).xyz;
      gl_Position=projectionMatrix*viewMatrix*vec4(world,1.0);
    }
   `,
    fragmentShader: `
    varying vec3 world;
    uniform sampler2D panorama;
    uniform float opacity;
    void main() {
      vec3 v=normalize(world-vec3(0.,1.,0.));
      vec2 uv=vec2(0.5+atan(v.x,-v.z)/6.283185307, 0.5+asin(clamp(v.y,-1.,1.))/3.141592654);
      gl_FragColor=vec4(texture2D(panorama,uv).rgb,opacity);
      #include <colorspace_fragment>
    }
   `,
  });
}

function release(group: T.Group) {
  const materials = new Set<T.Material>();
  const geometries = new Set<T.BufferGeometry>();
  group.traverse((obj) => {
    if (obj instanceof T.Mesh || obj instanceof T.Line) {
      geometries.add(obj.geometry);
      if (Array.isArray(obj.material)) obj.material.forEach((m) => materials.add(m));
      else materials.add(obj.material);
    }
  });
  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  group.clear();
}

function build(
  group: T.Group,
  { room, proposal, mode, selection }: SceneData,
  texture: T.Texture | undefined,
  extent: number,
) {
  const picks: T.Mesh[] = [];
  const radius = extent * 0.019;
  const sphere = new T.SphereGeometry(radius, 12, 10);
  const solid = new T.LineBasicMaterial({ color: accent });
  const outlines = new T.LineBasicMaterial({ color: highlight, depthTest: false });
  const dash = new T.LineDashedMaterial({
    color: highlight,
    dashSize: extent * 0.045,
    gapSize: extent * 0.02,
    depthTest: false,
  });
  const surface = (ceiling = false) =>
    mode === "texture" && texture
      ? textureSurface(texture, ceiling)
      : new T.MeshLambertMaterial({
          side: T.DoubleSide,
          color: 0xf0f3fc,
          transparent: ceiling,
          opacity: ceiling ? 0.17 : 1,
          depthWrite: !ceiling,
        });
  const normal = surface();
  function selectable(mesh: T.Mesh, id: string, part: Selection["part"]) {
    mesh.userData.pick = { id, part };
    group.add(mesh);
    picks.push(mesh);
  }
  function line(points: T.Vector3[], ghost: boolean, picked = false) {
    const l = new T.Line(
      new T.BufferGeometry().setFromPoints(points),
      ghost ? dash : picked ? outlines : solid,
    );
    if (ghost) l.computeLineDistances();
    l.renderOrder = ghost ? 4 : picked ? 3 : 1;
    group.add(l);
  }
  function face(points: T.Vector3[], ceiling = false) {
    const g = new T.BufferGeometry().setFromPoints(points);
    g.computeVertexNormals();
    return new T.Mesh(g, ceiling ? surface(true) : normal);
  }
  function diagram(r: Room, ghost: boolean) {
    for (const { id, a, b } of r.walls) {
      const p = at(a, false),
        q = at(b, false),
        u = at(a, true),
        v = at(b, true);
      const picked = selection?.part === "wall" && selection.id === id;
      line([p, q], ghost, picked);
      line([u, v], ghost, picked);
      if (!ghost) {
        const wall = face([p, q, u, u, q, v]);
        if (mode === "wire") wall.visible = false;
        selectable(wall, id, "wall");
      }
    }
    r.points.forEach((p, i) => {
      if (!p) return;
      const id = r.ring.pairs[i].id;
      line([at(p, false), at(p, true)], ghost);
      if (ghost) return;
      for (const part of ["top", "bottom"] as const) {
        const picked = selection?.id === id && selection.part === part;
        const point = new T.Mesh(
          sphere,
          new T.MeshBasicMaterial({ color: picked ? highlight : accent }),
        );
        point.position.copy(at(p, part === "top"));
        if (picked) point.scale.setScalar(1.45);
        selectable(point, id, part);
      }
    });
  }
  if (room.faces.length && mode !== "wire") {
    for (const top of [false, true])
      group.add(
        face(
          room.faces.flatMap((indices) => indices.map((i) => at(room.points[i]!, top))),
          top,
        ),
      );
  }
  diagram(room, false);
  if (proposal) diagram(proposal, true);
  return picks;
}

export function createScene(
  canvas: HTMLCanvasElement,
  src: string,
  onSelect: (s: Selection) => void,
  report: (problem: Failure | null) => void,
  onRestored: () => void,
) {
  const context = canvas.getContext("webgl2", { antialias: true, alpha: true });
  if (!context) throw new Error("WebGL");
  const renderer = new T.WebGLRenderer({ canvas, context, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new T.Scene();
  const group = new T.Group();
  const light = new T.DirectionalLight(0xfcfdff, 1.6);
  light.position.set(4, 7, 5);
  scene.add(group, new T.HemisphereLight(0xeaf1ff, 0x6e758d, 2.2), light);
  const camera = new T.PerspectiveCamera(42, 1, 0.001, 10000);
  const controls = new OrbitControls(camera, canvas);
  const ray = new T.Raycaster();
  const center = new T.Vector3();
  let extent = 2,
    manuallySet = false,
    active = true,
    available = true,
    requested = false;
  let current: SceneData | undefined;
  let texture: T.Texture | undefined;
  let picks: T.Mesh[] = [];
  let down: { x: number; y: number } | undefined;
  function draw() {
    if (!active || !available) return;
    try {
      renderer.render(scene, camera);
    } catch {
      report("webgl");
    }
  }
  function fit() {
    camera.position.copy(center).addScaledVector(new T.Vector3(0.86, 0.9, 1.03), extent);
    controls.target.copy(center);
    controls.update();
    draw();
  }
  function update(state: SceneData) {
    current = state;
    if (!active || !available) return;
    const bounds = new T.Box3();
    for (const p of state.room.points) {
      if (p) bounds.expandByPoint(at(p, true)).expandByPoint(at(p, false));
    }
    bounds.getCenter(center);
    extent = Math.max(0.01, bounds.getSize(new T.Vector3()).length());
    camera.near = extent * 0.0001;
    camera.far = Math.max(extent * 1000, camera.position.distanceTo(center) * 5);
    camera.updateProjectionMatrix();
    release(group);
    picks = build(group, state, texture, extent);
    if (!manuallySet && state.room.points.length) fit();
    else draw();
    if (state.mode === "texture" && !requested) {
      requested = true;
      new T.TextureLoader().load(
        src,
        (image) => {
          if (!active) {
            image.dispose();
            return;
          }
          image.colorSpace = T.SRGBColorSpace;
          image.wrapS = T.RepeatWrapping;
          texture = image;
          if (current) update(current);
        },
        undefined,
        () => {
          if (active && available) report("texture");
        },
      );
    }
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (w < 1 || h < 1 || !available) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw();
  }
  function orbit() {
    manuallySet = true;
  }
  function start(e: PointerEvent) {
    down = { x: e.clientX, y: e.clientY };
  }
  function pick(e: PointerEvent) {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 || !available) return;
    const b = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2(
        (2 * (e.clientX - b.left)) / b.width - 1,
        1 - (2 * (e.clientY - b.top)) / b.height,
      ),
      camera,
    );
    const hit = ray.intersectObjects(picks, false)[0];
    if (hit) onSelect(hit.object.userData.pick);
  }
  function lost(e: Event) {
    e.preventDefault();
    available = false;
    report("context");
  }
  controls.addEventListener("change", draw);
  controls.addEventListener("start", orbit);
  canvas.addEventListener("pointerdown", start);
  canvas.addEventListener("pointerup", pick);
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  return {
    update,
    fit,
    dispose() {
      active = false;
      observer.disconnect();
      controls.removeEventListener("change", draw);
      controls.removeEventListener("start", orbit);
      canvas.removeEventListener("pointerdown", start);
      canvas.removeEventListener("pointerup", pick);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      controls.dispose();
      release(group);
      texture?.dispose();
      renderer.dispose();
    },
  };
}
