import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Point3 } from "../geometry/index.ts";
import type { Selection } from "./editing.ts";
import { surfaces, type Room } from "./projections.ts";

export type MaterialMode = "white" | "wire" | "texture";
export type Comparison = "before" | "after" | "overlay";
type SceneData = {
  room: Room;
  proposal?: Room;
  comparison?: Comparison;
  companion?: Room;
  mode: MaterialMode;
  selection: Selection | null;
};
export type Failure = "webgl" | "context" | "texture";

const at = (p: Point3, top: boolean) => new T.Vector3(p.x, top ? p.h : 0, p.z);
const accent = 0x55b3ff;
const highlight = 0xffb74d;
const companionColor = 0xbf9aff;
const defaultView = new T.Vector3(0.86, 0.9, 1.03).normalize();

export function modelBounds({ room, proposal, companion }: SceneData) {
  const bounds = new T.Box3();
  // Before, after and overlay share one frame, including any raised ceiling.
  for (const layer of [room, proposal, companion]) {
    for (const p of layer?.points ?? []) {
      if (p) bounds.expandByPoint(at(p, true)).expandByPoint(at(p, false));
    }
  }
  return bounds;
}

export function modelDistance(camera: T.PerspectiveCamera, extent: number) {
  // The bounding sphere covers every orbit. Allow for enlarged corner markers
  // and a margin, then fit to the narrower of the horizontal and vertical views.
  const vertical = T.MathUtils.degToRad(camera.getEffectiveFOV() / 2);
  const halfAngle = Math.atan(Math.tan(vertical) * Math.min(1, camera.aspect));
  return (extent * 0.56) / Math.sin(halfAngle);
}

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

export function buildModel(
  group: T.Group,
  { room, proposal, companion, mode, selection, comparison = "overlay" }: SceneData,
  texture: T.Texture | undefined,
  extent: number,
) {
  const picks: (T.Mesh | T.Line)[] = [];
  const radius = extent * 0.019;
  const sphere = new T.SphereGeometry(radius, 12, 10);
  const marker = new T.BoxGeometry(radius * 1.4, radius * 1.4, radius * 1.4);
  const pickedColor = proposal?.moved && comparison === "overlay" ? 0x64f5db : highlight;
  const outlines = new T.LineBasicMaterial({ color: pickedColor, depthTest: false });
  const dash = new T.LineDashedMaterial({
    color: highlight,
    dashSize: extent * 0.045,
    gapSize: extent * 0.02,
    depthTest: false,
  });
  const surface = (ceiling: boolean, other: boolean) =>
    mode === "texture" && texture
      ? textureSurface(texture, ceiling)
      : new T.MeshLambertMaterial({
          side: T.DoubleSide,
          color: other ? 0xc0a3ff : 0xf0f3fc,
          transparent: ceiling || other,
          opacity: ceiling ? 0.17 : other ? 0.55 : 1,
          depthWrite: !ceiling && !other,
        });
  function selectable(mesh: T.Mesh | T.Line, id: string, part: Selection["part"]) {
    mesh.userData.pick = { id, part };
    group.add(mesh);
    picks.push(mesh);
  }
  function line(points: T.Vector3[], material: T.LineBasicMaterial, wall?: string) {
    const l = new T.Line(new T.BufferGeometry().setFromPoints(points), material);
    if (material instanceof T.LineDashedMaterial) l.computeLineDistances();
    l.renderOrder = material.depthTest ? 1 : 4;
    if (wall) selectable(l, wall, "wall");
    else group.add(l);
  }
  function face(points: T.Vector3[], material: T.Material, wall?: string) {
    const g = new T.BufferGeometry().setFromPoints(points);
    g.computeVertexNormals();
    const mesh = new T.Mesh(g, material);
    if (wall) selectable(mesh, wall, "wall");
    else {
      group.add(mesh);
      // An opaque floor or companion surface stops the ray without selecting a wall.
      if (!material.transparent) picks.push(mesh);
    }
  }
  function diagram(r: Room, layer: "active" | "companion" | "proposal") {
    const other = layer === "companion";
    const ghost = layer === "proposal";
    const normal = surface(false, other);
    const stroke = ghost
      ? dash
      : new T.LineBasicMaterial({ color: other ? companionColor : accent });
    if (!ghost && r.faces.length && mode !== "wire") {
      for (const top of [false, true])
        face(
          r.faces.flatMap((indices) => indices.map((i) => at(r.points[i]!, top))),
          top ? surface(true, other) : normal,
        );
    }
    if (r.closure) {
      const { a, b } = r.closure;
      const span = Math.min(extent * 0.045, Math.hypot(a.x - b.x, a.z - b.z) / 7);
      const boundary = new T.LineDashedMaterial({
        color: other ? 0x7133c4 : ghost ? highlight : 0x075bba,
        dashSize: span,
        gapSize: span * 0.7,
        depthTest: false,
      });
      line([at(a, false), at(b, false)], boundary);
    }
    for (const { id, a, b } of r.walls) {
      const p = at(a, false),
        q = at(b, false),
        u = at(a, true),
        v = at(b, true);
      const picked = layer === "active" && selection?.part === "wall" && selection.id === id;
      const wire = layer === "active" && mode === "wire" ? id : undefined;
      line([p, q], picked ? outlines : stroke, wire);
      line([u, v], picked ? outlines : stroke, wire);
      if (!ghost && mode !== "wire") face([p, q, u, u, q, v], normal, other ? undefined : id);
    }
    r.points.forEach((p, i) => {
      if (!p) return;
      const id = r.ring.pairs[i].id;
      if (r.moved && !r.moved.has(id)) return;
      line([at(p, false), at(p, true)], stroke);
      if (ghost && !r.moved) return; // Ordinary comparison layers are line-only.
      for (const part of ["top", "bottom"] as const) {
        const picked = !other && !ghost && selection?.id === id && selection.part === part;
        const point = new T.Mesh(
          other ? marker : sphere,
          new T.MeshBasicMaterial({
            color: ghost ? highlight : other ? companionColor : picked ? pickedColor : accent,
            depthTest: !ghost,
            depthWrite: !ghost,
          }),
        );
        point.position.copy(at(p, part === "top"));
        if (picked) point.scale.setScalar(1.45);
        if (ghost) {
          point.scale.setScalar(0.72);
          point.renderOrder = 5;
        }
        if (other || ghost) group.add(point);
        else selectable(point, id, part);
      }
    });
  }
  // The overlay contains only changed edges. Rebuild the complete shell from
  // its ring for the after view.
  diagram(proposal && comparison === "after" ? surfaces(proposal.ring) : room, "active");
  if (companion) diagram(companion, "companion");
  if (proposal && comparison === "overlay") diagram(proposal, "proposal");
  return picks;
}

export function pickModel(ray: T.Raycaster, picks: ReturnType<typeof buildModel>, pixel: number) {
  ray.params.Line.threshold = pixel * 4;
  const hits = ray.intersectObjects(picks, false);
  // In wire mode a visible endpoint wins over an edge crossing it. Solid
  // models have only meshes in the pick list, so the nearer wall occludes it.
  return (hits.find((h) => h.object instanceof T.Mesh) ?? hits[0])?.object.userData.pick as
    Selection | undefined;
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
  let picks: ReturnType<typeof buildModel> = [];
  let down: { x: number; y: number } | undefined;
  function draw() {
    if (!active || !available) return;
    try {
      renderer.render(scene, camera);
    } catch {
      report("webgl");
    }
  }
  function fit(keepDirection = false) {
    manuallySet = keepDirection;
    const direction = keepDirection
      ? camera.position.clone().sub(controls.target).normalize()
      : defaultView;
    camera.position.copy(center).addScaledVector(direction, modelDistance(camera, extent));
    controls.target.copy(center);
    controls.update();
    draw();
  }
  function update(state: SceneData) {
    const changedRooms = !!state.companion !== !!current?.companion;
    current = state;
    if (!active || !available) return;
    const bounds = modelBounds(state);
    bounds.getCenter(center);
    extent = Math.max(0.01, bounds.getSize(new T.Vector3()).length());
    camera.near = extent * 0.0001;
    camera.far = Math.max(extent * 1000, camera.position.distanceTo(center) * 5);
    camera.updateProjectionMatrix();
    release(group);
    picks = buildModel(group, state, texture, extent);
    if ((!manuallySet || changedRooms) && !bounds.isEmpty()) fit(manuallySet);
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
    const previous = modelDistance(camera, extent);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (current) {
      // Expanding or restoring the pane keeps the user's direction, pan and relative zoom.
      const scale = modelDistance(camera, extent) / previous;
      camera.position.sub(controls.target).multiplyScalar(scale).add(controls.target);
      controls.update();
    }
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
    const halfHeight =
      camera.position.distanceTo(controls.target) *
      Math.tan(T.MathUtils.degToRad(camera.getEffectiveFOV() / 2));
    const hit = pickModel(ray, picks, (2 * halfHeight) / b.height);
    if (hit) onSelect(hit);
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
