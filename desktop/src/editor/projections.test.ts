import { strict as assert } from "node:assert";
import { test } from "node:test";
import { addPair, closeRing, toggleGap } from "./editing.ts";
import { sampleWall, surfaces, thresholdDifference, type Room } from "./projections.ts";
import type { Ring } from "../model.ts";
import { ENGINE_VERSION, fit, unproject } from "../geometry/index.ts";
import { ceiling } from "../geometry/level.ts";
import { recordPreview } from "../core/history.ts";
import {
  Box3,
  Group,
  Line,
  LineDashedMaterial,
  Mesh,
  PerspectiveCamera,
  Raycaster,
  Texture,
  Vector3,
} from "three";
import { buildModel, modelBounds, modelDistance, pickModel } from "./scene.ts";

const room = [0.125, 0.375, 0.625, 0.875].reduce<Ring>(
  (r, u) => addPair(r, { u, v: 0.25 }, { u, v: 0.75 }),
  { id: "r", pairs: [], closed: false },
);

test("MA9 三维对照共用能容纳两稿墙顶的取景范围", () => {
  const original = surfaces(closeRing(room));
  const raised = surfaces(ceiling(original.ring, 4));
  for (const comparison of ["before", "after", "overlay"] as const) {
    const state = { comparison, mode: "white" as const, selection: null };
    const bounds = modelBounds({ ...state, room: original, proposal: raised });
    assert.ok(Math.abs(bounds.max.y - 4) < 1e-8);
    assert.ok(bounds.equals(modelBounds({ ...state, room: raised, proposal: original })));
  }
});

test("DR2/ED5: both rooms fit the portrait 3D pane and remain in frame when expanded or rotated", () => {
  // Two adjoining rooms with an offset kitchen, in camera heights.
  const corners = [
    [-1.5, -3.3],
    [1.5, -3.3],
    [2.5, 4.1],
    [-1.5, 4.1],
  ].flatMap(([x, z]) => [new Vector3(x, 0, z), new Vector3(x, 1.8, z)]);
  const bounds = new Box3().setFromPoints(corners);
  const target = bounds.getCenter(new Vector3());
  const extent = bounds.getSize(new Vector3()).length();
  const camera = new PerspectiveCamera(42, 450 / 555);
  for (const aspect of [450 / 555, 320 / 600, 980 / 460]) {
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    for (const eye of [new Vector3(0.86, 0.9, 1.03), new Vector3(-1, 1.6, -0.3)]) {
      camera.position.copy(target).addScaledVector(eye.normalize(), modelDistance(camera, extent));
      camera.lookAt(target);
      camera.updateMatrixWorld();
      const points = corners.map((p) => p.clone().project(camera));
      assert.ok(
        points.every((p) => Math.max(Math.abs(p.x), Math.abs(p.y)) <= 0.96),
        "Kitchen corner projected to " + points[7].x + " at " + aspect,
      );
    }
  }
});

function doorRoom(id: string, threshold: number, far: number) {
  let ring: Ring = { id, closed: false, pairs: [] };
  for (const [x, z] of [
    [-1, threshold],
    [1, threshold],
    [1, far],
    [-1, far],
  ]) {
    const { top, bottom } = unproject(x, z, 2);
    ring = addPair(ring, top, bottom);
  }
  const [from, to] = ring.pairs;
  ring.closure = { groupId: "door", from: from.id, to: to.id, evidence: "visible" };
  return surfaces(closeRing(ring));
}

test("DR2/DR3: each side keeps its own dashed boundary and three physical walls, including at the camera", () => {
  const sides: Room[] = [];
  for (const [id, start, far] of [
    ["A", 0, -2],
    ["B", 0.1, 2],
  ] as const) {
    const geometry = doorRoom(id, start, far);
    const { pairs } = geometry.ring;
    assert.deepEqual(geometry.issues, []);
    assert.equal(geometry.faces.length, 2);
    assert.deepEqual(
      geometry.walls.map((wall) => wall.id),
      pairs.slice(1).map((p) => p.id),
    );
    assert.equal(geometry.closure?.id, pairs[0].id);
    assert.ok(Math.abs(geometry.closure!.a.z - start) < 1e-9);
    sides.push(geometry);
  }
  const [a, b] = sides;
  const { a: p, b: q } = b.closure!;
  for (const ends of [
    [p, q],
    [q, p],
  ]) {
    const diff = thresholdDifference(a, {
      ...b,
      closure: { ...b.closure!, a: ends[0], b: ends[1] },
    })!;
    assert.ok(diff.angle < 1e-9 && Math.abs(diff.midpoint - 0.1) < 1e-9);
  }
  Object.assign(b.ring.closure!, { evidence: "uncertain" });
  assert.equal(thresholdDifference(a, b), undefined);
});

test("DR5: opposite point order and a sideways offset do not inflate the normal gap", () => {
  const a = doorRoom("A", 0, -2);
  const b = doorRoom("B", 0.12, 2);
  const moved = (x: number, z = 0.12) => ({ x, z, h: 2 });
  const opening = (p: ReturnType<typeof moved>, q: typeof p) => ({
    ...b,
    closure: { ...b.closure!, a: p, b: q },
  });
  const shifted = opening(moved(1.3), moved(-0.7));
  for (const diff of [thresholdDifference(a, shifted)!, thresholdDifference(shifted, a)!]) {
    assert.equal(diff.reversed, true);
    assert.ok(Math.abs(diff.slide! - 0.3) < 1e-9 && Math.abs(diff.gap! - 0.12) < 1e-9);
    assert.ok(diff.midpoint > diff.gap!);
    assert.ok(Math.abs(diff.axes!) < 1e-9);
  }
  const apart = thresholdDifference(a, opening(moved(1.1), moved(2.4)))!;
  assert.equal(apart.relation, "apart");
  assert.equal(apart.gap, undefined);
  const cross = thresholdDifference(a, opening(moved(0, -1), moved(0, 1)))!;
  assert.equal(cross.relation, "crossing");
  assert.equal(cross.reversed, undefined);
  assert.equal(cross.gap, undefined);
});

test("DR2/DR3: the joint 3D scene keeps both dashed openings, with pickable walls only on the active side", () => {
  const side = doorRoom("A", 0, -2);
  const companion = doorRoom("B", 0.125, 2);
  const group = new Group();
  const picks = buildModel(
    group,
    { room: side, companion, mode: "white", selection: null },
    undefined,
    4,
  );
  const lines = group.children.filter(
    (obj): obj is Line => obj instanceof Line && obj.material instanceof LineDashedMaterial,
  );
  assert.equal(lines.length, 2);
  const otherCorners = group.children.filter(
    (obj) => obj instanceof Mesh && obj.geometry.type === "BoxGeometry",
  );
  assert.equal(otherCorners.length, companion.points.length * 2);
  assert.ok(otherCorners.every((obj) => !obj.userData.pick));
  const z = lines.map((line) => line.geometry.getAttribute("position").getZ(0));
  assert.ok(z.some((v) => Math.abs(v) < 1e-7));
  assert.ok(z.includes(0.125));
  assert.equal(
    group.children.filter(
      (obj) => obj instanceof Mesh && obj.geometry.getAttribute("position").count === 6,
    ).length,
    10,
  );
  assert.deepEqual(
    picks.filter((m) => m.userData.pick?.part === "wall").map((m) => m.userData.pick.id),
    side.walls.map((w) => w.id),
  );
});
test("ED7 a visible rear corner can be picked through a wireframe, not a solid wall", () => {
  const shape = surfaces(closeRing(room));
  const { x, z } = shape.points[0]!;
  const eye = new Vector3(-3 * x, 1, 0);
  const ray = new Raycaster(eye, new Vector3(x, 0, z).sub(eye).normalize());
  for (const mode of ["white", "wire"] as const) {
    const group = new Group();
    const objects = buildModel(group, { room: shape, mode, selection: null }, undefined, 3);
    group.updateMatrixWorld();
    const hit = pickModel(ray, objects, 0.005)!;
    if (mode === "white") assert.equal(hit.part, "wall");
    else {
      assert.deepEqual(hit, { id: room.pairs[0].id, part: "bottom" });
      const middle = new Raycaster(eye, new Vector3(-1, 0, 0));
      assert.equal(pickModel(middle, objects, 0.005), undefined);
      middle.ray.direction.set(-1, -1 / (4 * Math.abs(x)), 0).normalize();
      assert.equal(pickModel(middle, objects, 0.005)?.part, "wall");
    }
  }
});

test("ED7 从下方点击不透明地板不能选中后面的墙", () => {
  const shape = surfaces(closeRing(room));
  const eye = new Vector3(0, -3, 0);
  const ray = new Raycaster(eye, new Vector3(shape.points[2]!.x, 1, 0).sub(eye).normalize());
  for (const mode of ["white", "texture"] as const) {
    const group = new Group();
    const picks = buildModel(group, { room: shape, mode, selection: null }, new Texture(), 3);
    group.updateMatrixWorld();
    assert.equal(pickModel(ray, picks, 0.005), undefined);
  }
});

test("ED3/ED5 an open room has no lid or floor; a gap removes only its own wall", () => {
  const open = surfaces(room);
  assert.equal(open.walls.length, 3);
  assert.equal(open.faces.length, 0);
  const closed = surfaces(closeRing(room));
  assert.equal(closed.walls.length, 4);
  assert.equal(closed.faces.length, 2);
  const gap = surfaces(toggleGap(room, room.pairs[1].id));
  assert.deepEqual(
    gap.walls.map((w) => w.id),
    [room.pairs[0].id, room.pairs[2].id],
  );
  assert.equal(gap.faces.length, 0);
});
test("ED2/ED5 wall boundaries curve towards the nadir and zenith; seam takes the short arc", () => {
  const walls = surfaces(closeRing(room)).walls;
  const sample = sampleWall(walls[3]);
  assert.ok(sample.top.length > 2);
  const maxU = Math.max(...sample.top.map((q) => q.u)),
    minU = Math.min(...sample.top.map((q) => q.u));
  assert.ok(Math.abs(maxU - minU - 0.25) < 1e-8);
  const mid = sample.top.length >> 1;
  assert.ok(sample.top[mid].v < 0.25);
  assert.ok(sample.bottom[mid].v > 0.75);
});
test("ED3 no imaginary surface across an unparsable wall or a camera-crossing edge", () => {
  const bad = structuredClone(closeRing(room));
  bad.pairs[0].bottom.v = 0.45;
  const partial = surfaces(bad);
  assert.equal(partial.walls.length, 2);
  assert.equal(partial.faces.length, 0);
  const throughCamera = addPair(
    addPair({ id: "x", pairs: [], closed: false }, { u: 0.3, v: 0.25 }, { u: 0.3, v: 0.75 }),
    { u: 0.8, v: 0.25 },
    { u: 0.8, v: 0.75 },
  );
  assert.equal(surfaces(throughCamera).walls.length, 0);
});

test("MA2/DR3 only the moved corner and both incident walls get 3D fit dashes", () => {
  const input = closeRing(
    [0.123, 0.381, 0.623, 0.87].reduce<Ring>(
      (r, u) => addPair(r, { u, v: 0.26 }, { u: u + 0.002, v: 0.76 }),
      { id: "room", pairs: [], closed: false },
    ),
  );
  const [a, b, c, d] = input.pairs;
  input.closure = { groupId: "door", from: b.id, to: c.id, evidence: "visible" };
  const options = { edges: [d.id, a.id], axis: c.id };
  const result = fit(input, options);
  assert.ok(result.ok);
  assert.deepEqual(
    result.moves.map((m) => m.id),
    [a.id],
  );
  const [fitRecord] = recordPreview(
    { ring: input, past: [], future: [], previews: [], sequence: 1 },
    options,
    result,
    ENGINE_VERSION,
    true,
  ).previews;
  const proposal = surfaces(fitRecord.output, fitRecord);
  const model = new Group();
  buildModel(
    model,
    { room: surfaces(input), proposal, mode: "wire", selection: null },
    undefined,
    3,
  );
  const dashed = model.children.filter(
    (o) => o instanceof Line && o.material instanceof LineDashedMaterial,
  );
  // One original opening, four horizontal edges and one moved vertical.
  assert.equal(dashed.length, 6);
  // Mark both proposed endpoints without adding draggable targets to the overlay.
  const markers = model.children.filter((o) => o instanceof Mesh && !o.userData.pick);
  assert.equal(markers.length, 2);
  assert.ok(markers.every((m) => m.position.x === proposal.points[0]!.x));
  const comparison = new Group();
  buildModel(
    comparison,
    { room: surfaces(input), proposal: surfaces(result.ring), mode: "wire", selection: null },
    undefined,
    3,
  );
  assert.ok(!comparison.children.some((o) => o instanceof Mesh && !o.userData.pick));
  assert.equal(proposal.closure, undefined);
  assert.equal(proposal.ring.pairs.length, 4);

  // Switching away from the sparse overlay must restore the full physical
  // shell, including the unmodified wall, without filling the doorway.
  for (const comparison of ["before", "after"] as const) {
    const solid = new Group();
    const picks = buildModel(
      solid,
      { room: surfaces(input), proposal, comparison, mode: "white", selection: null },
      undefined,
      3,
    );
    const expected = surfaces(comparison === "after" ? result.ring : input);
    const foot = picks.find(
      (m) => m.userData.pick?.id === a.id && m.userData.pick.part === "bottom",
    )!;
    assert.equal(foot.position.x, expected.points[0]!.x);
    assert.equal(foot.position.z, expected.points[0]!.z);
    assert.deepEqual(
      picks.filter((m) => m.userData.pick?.part === "wall").map((m) => m.userData.pick.id),
      [a.id, c.id, d.id],
    );
    assert.equal(solid.children.filter((m) => m instanceof Mesh && !m.userData.pick).length, 2);
    assert.equal(
      solid.children.filter((o) => o instanceof Line && o.material instanceof LineDashedMaterial)
        .length,
      1,
    );
  }
});
