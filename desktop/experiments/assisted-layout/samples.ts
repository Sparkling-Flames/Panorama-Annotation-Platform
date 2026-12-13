// Local research CLI. The project is opened read-only. Never activate the editor,
// write preview histories or read references in this process.
import { readFileSync } from "node:fs";
import { parse } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { rows } from "../../src/project/rows.ts";
import type { Project } from "../../src/project/model.ts";
import { FORMAT, RELEASE } from "../../src/contracts.ts";
import { runTeam } from "./experiment.ts";
import { runVotes } from "./votes.ts";
import { arcTeam, buildingSplit, cohortsFor, DEVELOPMENT, sourceReview } from "./arc_inputs.ts";
import { selectTeam } from "../../src/consensus/selection.ts";
import { toolActivity } from "./evidence.ts";
import { withheld } from "./withheld.ts";
import { algorithm } from "../../src/consensus/matching.ts";
import { assess, type XY } from "./geometry.ts";
import type { Ring } from "../../src/model.ts";

type Replay = {
  photo: string;
  id: string[];
  variants: {
    pts: number[][];
    angles: number[];
    direct: number[];
    axes: number;
    support: [string, ...number[]][][];
  }[];
};
function readReplay(file: string): Replay[] {
  const html = readFileSync(file, "utf8");
  const marker = "const data=";
  const start = html.indexOf(marker),
    end = html.indexOf("], $=id=>", start);
  if (start < 0 || end < 0) throw Error("Unrecognized offline replay. No scripts are executed.");
  return JSON.parse(html.slice(start + marker.length, end + 1));
}

function readProject(path: string): Project {
  const db = new DatabaseSync(path, { readOnly: true, allowExtension: false });
  try {
    db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;");
    if (db.prepare("PRAGMA user_version").get()?.user_version !== FORMAT)
      throw Error("Unexpected project format");
    const row = db.prepare("SELECT data FROM workspace WHERE kind='project'").get();
    if (typeof row?.data !== "string") throw Error("Missing project");
    return JSON.parse(row.data);
  } finally {
    db.close();
  }
}

function checkReproduction(r: Replay, sample: ReturnType<typeof runTeam>) {
  const saved = r.variants[0];
  const xy = sample.frame?.xy;
  if (
    !xy ||
    sample.applied !== r.id.length ||
    sample.n !== r.id.length ||
    xy.length !== saved.pts.length
  )
    throw Error("Roster or footprint mismatch " + r.photo);
  const errors = xy.map(([x, z], i) => {
    const [X, Z, u, b, t] = saved.pts[i],
      p = sample.ring!.pairs[i];
    if (
      saved.direct[i] !== sample.direct[i] ||
      saved.support[i]
        .map((a) => a[0])
        .sort()
        .join("/") !==
        sample.ledger[i].sources
          .map((a) => a.person)
          .sort()
          .join("/")
    )
      throw Error("Support mismatch " + r.photo);
    return Math.max(
      Math.hypot(x - X, z - Z),
      Math.abs(p.top.u * 1024 - u),
      Math.abs(p.top.v * 512 - t),
      Math.abs(p.bottom.v * 512 - b),
    );
  });
  const max = Math.max(...errors);
  if (max > 1e-6) throw Error("M0 replay mismatch " + r.photo + " " + max);
  return max;
}

function toolTasks(list: ReturnType<typeof rows>) {
  return new Set(list.filter((r) => r.task.assist && !r.task.source).map((r) => r.task.taskId));
}

function collect(path: string, replayPath?: string, extraBuildings: string[] = [], study = false) {
  const observe = study ? runVotes : runTeam;
  const project = readProject(path);
  const projectRows = rows(project);
  const byAsset = Map.groupBy(projectRows, (r) => r.task.media.id);
  const replay = replayPath ? readReplay(replayPath) : [];
  const old = new Map(replay.map((r) => [r.photo, r]));
  const buildings = new Set([...replay.map((r) => r.photo.split("-")[0]), ...extraBuildings]);
  const samples = [];
  for (const asset of project.assets) {
    const image = parse(asset.name).name;
    const list = byAsset.get(asset.id) ?? [];
    if (!replayPath) {
      for (const task of toolTasks(list)) {
        const sample = observe(list, task, "actual");
        samples.push({ image, cohort: "actual", task, ...sample });
      }
      continue;
    }
    if (!buildings.has(image.split("-")[0])) continue;
    const manual = list.filter(
      (r) => r.task.target === "手工主样本" && !r.task.assist && r.task.purpose === "trial",
    );
    if (!manual.length) continue;
    const task = manual[0].task.taskId;
    if (manual.some((r) => r.task.taskId !== task))
      throw Error("Multiple historical targets " + image);
    const historic = old.get(image);
    if (historic) {
      const assignmentIds = manual
        .filter((r) => historic.id.includes(r.manifest.participantId))
        .map((r) => r.task.id);
      const sample = observe(list, task, "range", { assignmentIds });
      const error = checkReproduction(historic, sample);
      samples.push({ image, cohort: "replay", error, ...sample });
    }
    for (const mode of ["straighten", "range"] as const) {
      const sample = observe(list, task, mode);
      samples.push({ image, cohort: mode, ...sample });
    }
  }
  if (samples.filter((s) => s.cohort === "replay").length !== replay.length)
    throw Error("Incomplete replay");
  return { version: RELEASE, algorithm, buildings: [...buildings].sort(), samples };
}

function collectArc(path: string, subset: string, condition: string, traceAll = false) {
  const project = readProject(path),
    projectRows = rows(project);
  const groups = Map.groupBy(projectRows, (r) => r.task.media.id);
  const historical = (r: (typeof projectRows)[number]) =>
    r.task.target === "手工主样本" && !r.task.assist && r.task.purpose === "trial";
  const panels = ["straighten", "range", "subset-a", "subset-b"];
  const cases = project.assets.map((asset) => {
    const image = parse(asset.name).name;
    const list = groups.get(asset.id) ?? [];
    return { image, building: image.split("-")[0], list, manual: list.filter(historical) };
  });
  if (subset === "actual" && condition === "actual") {
    const samples = cases.flatMap(({ image, list }) => {
      return [...toolTasks(list)].map((task) => ({
        image,
        task,
        cohort: "actual",
        ...arcTeam(list, task, "actual", undefined, traceAll),
      }));
    });
    return { version: RELEASE, algorithm, subset, condition, buildings: [], samples };
  }
  if ((subset !== "development" && subset !== "reserved") || !panels.includes(condition))
    throw Error("Unknown research condition");
  const split = buildingSplit(
    cases.filter((c) => c.manual.length).map((c) => c.building),
    DEVELOPMENT,
  );
  if (split.reserved.length !== 8) throw Error("Unexpected number of reserved buildings");
  const buildings = split[subset];
  const [a, b] = cohortsFor(projectRows.filter(historical).map((r) => r.manifest.participantId));
  const adopt = condition === "subset-a" ? a : condition === "subset-b" ? b : undefined;
  const samples = [];
  const seen = new Set<string>();
  for (const { image, building, list, manual } of cases) {
    if (!manual.length || !buildings.includes(building)) continue;
    const task = manual[0].task.taskId;
    if (seen.has(image) || manual.some((r) => r.task.taskId !== task))
      throw Error("Not one group per image");
    seen.add(image);
    const sample = arcTeam(
      list,
      task,
      condition === "range" ? "range" : "straighten",
      adopt,
      traceAll,
    );
    if (condition !== "straighten") delete sample.calibration;
    samples.push({ image, cohort: condition, ...sample });
  }
  if (new Set(samples.map((r) => r.image.split("-")[0])).size !== buildings.length)
    throw Error("Incomplete building coverage");
  return {
    version: RELEASE,
    algorithm,
    subset,
    condition,
    buildings,
    assigned: [a.size, b.size],
    samples,
  };
}

function collectedFolds(path: string, subset: string, building: string, traceAll = false) {
  const project = readProject(path);
  const indexed = Map.groupBy(rows(project), (r) => r.task.media.id);
  const images = project.assets.flatMap((asset) => {
    const image = parse(asset.name).name;
    const list = indexed.get(asset.id) ?? [];
    const manual = list.filter(
      (r) => r.task.target === "手工主样本" && !r.task.assist && r.task.purpose === "trial",
    );
    if (!manual.length) return [];
    const task = manual[0].task.taskId;
    if (manual.some((r) => r.task.taskId !== task)) throw Error("Not a single manual team");
    return [{ image, list, building: image.split("-")[0], task }];
  });
  const split = buildingSplit(
    images.map((c) => c.building),
    DEVELOPMENT,
  );
  if ((subset !== "development" && subset !== "reserved") || !split[subset].includes(building))
    throw Error("Wrong split");
  return images
    .filter((c) => c.building === building)
    .flatMap(({ image, list, task }) =>
      withheld(list, task, traceAll).map(({ train, test }) => ({ image, train, test })),
    );
}

if (process.argv[2] === "sources") {
  const project = readProject(process.argv[3]);
  const byAsset = Map.groupBy(rows(project), (r) => r.task.media.id);
  const tasks = project.assets.flatMap(({ id, name }) => {
    const list = byAsset.get(id) ?? [];
    return [...toolTasks(list)].map((task) => {
      const team = selectTeam(list, task, {});
      return {
        image: name,
        task,
        n: team.N,
        sources: sourceReview(team.inputs, list),
        activity: toolActivity(team, list),
      };
    });
  });
  process.stdout.write(JSON.stringify({ version: RELEASE, tasks }, null, 2));
} else if (["withheld", "withheld-ballots"].includes(process.argv[2])) {
  const [path, subset, building] = process.argv.slice(3);
  process.stdout.write(
    JSON.stringify(collectedFolds(path, subset, building, process.argv[2] === "withheld-ballots")),
  );
} else if (["arc", "ballots"].includes(process.argv[2])) {
  const [project, subset, condition] = process.argv.slice(3);
  process.stdout.write(
    JSON.stringify(collectArc(project, subset, condition, process.argv[2] === "ballots")),
  );
} else if (process.argv[2] === "audit") {
  const items: { ring: Ring; proposals: { xy: XY[]; caps?: number[]; wide?: boolean }[] }[] =
    JSON.parse(readFileSync(0, "utf8"));
  process.stdout.write(
    JSON.stringify(
      items.map(({ ring, proposals }) =>
        proposals.map(({ xy, caps, wide }) => assess(ring, xy, wide ?? false, caps)),
      ),
    ),
  );
} else {
  const study = process.argv[2] === "--votes";
  const [path, replay, ...extra] = process.argv.slice(study ? 3 : 2);
  process.stdout.write(JSON.stringify(collect(path, replay, extra, study)));
}
