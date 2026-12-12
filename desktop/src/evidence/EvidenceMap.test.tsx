import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CLOCK, INTERACTION, type Job, type Receipt } from "../contracts.ts";
import { compare, type Comparison } from "../consensus/index.ts";
import type { Row } from "../project/rows.ts";
import { labels } from "../editor/shared.tsx";
import { EvidenceMap } from "./EvidenceMap.tsx";

function row(person: string, us: number[], opening = false): Row {
  const task: Job = {
    id: "assignment-" + person,
    taskId: "room",
    purpose: "formal",
    assist: false,
    target: "room",
    instruction: "",
    media: {
      id: "image",
      file: "p.jpg",
      width: 2048,
      height: 1024,
      bytes: 256,
      mime: "image/jpeg",
    },
  };
  if (opening)
    task.space = {
      kind: "doorway",
      key: "A",
      label: "A",
      groupId: "door",
      anchor: { u: 0.25, v: 0.5 },
    };
  const at = "2026-12-12T01:00:00Z";
  const answer: Receipt = {
    recordId: "rec-" + person,
    receivedAt: at,
    consent: { version: "v1", at },
    revision: {
      assignmentId: task.id,
      id: "rev-" + person,
      parentId: null,
      actual: "specified",
      outcome: "complete",
      createdAt: at,
      note: "",
      program: "1",
      interaction: INTERACTION,
      previews: [],
      effort: { rule: CLOCK, sessions: [] },
      ring: {
        id: "outline",
        closed: true,
        pairs: us.map((u, i) => {
          const end = (id: string, v: number) => ({
            id: id + i,
            u,
            v,
            source: "click" as const,
            original: { u, v },
          });
          return { id: "p" + i, top: end("t", 0.25), bottom: end("b", 0.75) };
        }),
      },
    },
  };
  if (opening)
    answer.revision.ring.closure = { groupId: "door", from: "p3", to: "p0", evidence: "inferred" };
  return {
    task,
    selected: answer,
    receipts: [answer],
    status: "received",
    manifest: {
      format: "panotask",
      version: 1,
      requires: opening ? ["spaces-1"] : ["single-room"],
      participantId: person,
      projectId: "project",
      batchId: "batch",
      packageId: "package-" + person,
      notice: { version: "v1", text: "Test" },
      tasks: [task],
    },
  };
}

function scene(comparison: Comparison, a?: string, b?: string, person?: string) {
  return {
    comparison,
    a,
    b,
    person,
    lang: "zh" as const,
    t: labels("zh"),
    onCorner: vi.fn(),
    onPerson: vi.fn(),
  };
}
const button = (name: string) => screen.getByRole("button", { name });
const pano = () => screen.getByLabelText("复核全景");
const plan = () => screen.getByLabelText("复核俯视图");

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 300));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("RV4 disjoint A and B supporters can be located in both views without drawing a spurious ring", () => {
  const first = [0, 0.125, 0.25, 0.5, 0.75],
    second = [0, 0.25, 0.375, 0.5, 0.75];
  const c = compare([row("A", first), row("B", first), row("C", second), row("D", second)], "room");
  expect(c.ring).toBeUndefined();
  const props = scene(c);
  const ui = render(<EvidenceMap {...props} />);
  expect(pano().querySelector("image")?.getAttribute("href")).toBe("pano://studio/media/image");
  expect(pano().querySelector("[data-wall]")).toBeNull();
  expect(plan().querySelector("polygon, [data-wall]")).toBeNull();
  fireEvent.click(button("全景选角 C2"));
  expect(props.onCorner).toHaveBeenCalledWith(c.groups[1].id);
  ui.rerender(<EvidenceMap {...props} a={c.groups[1].id} />);
  fireEvent.click(button("俯视选角 C6"));
  expect(props.onCorner).toHaveBeenLastCalledWith(c.groups[5].id);
  ui.rerender(<EvidenceMap {...props} a={c.groups[1].id} b={c.groups[5].id} />);
  expect(screen.getByLabelText("上点放大").querySelectorAll("[data-member]")).toHaveLength(2);
  fireEvent.click(button("叠加原答"));
  expect(screen.getByLabelText("上点放大").querySelectorAll(".em-sample")).toHaveLength(4);
  expect(screen.getByLabelText("上点放大").querySelectorAll("[data-member]")).toHaveLength(2);
  fireEvent.click(button("查看 C 的上点"));
  expect(props.onPerson).toHaveBeenCalledWith("C");
  expect(plan().querySelector("[data-wall]")).toBeNull();
});

test("RV3/4 seam magnification distinguishes first clicks, submitted endpoints and rejected corners", () => {
  const a = row("A", [0.99, 0.25, 0.5, 0.75]),
    b = row("B", [0.01, 0.25, 0.4, 0.5, 0.75]),
    c = row("C", [0, 0.25, 0.5, 0.75]);
  const p = c.selected!.revision.ring.pairs[0];
  p.top = { ...p.top, u: 0.98, source: "manual", original: { u: 0.97, v: 0.25 } };
  p.bottom = { ...p.bottom, u: 0.02, source: "manual" };
  const report = compare([a, b, c], "room");
  const snapshot = structuredClone(report);
  const props = scene(report, report.groups[0].id);
  const ui = render(<EvidenceMap {...props} />);
  expect(report.ring?.pairs).toHaveLength(4);
  expect(screen.queryByRole("button", { name: "全景选角 C5" })).toBeNull();
  fireEvent.click(button("显示落选角"));
  fireEvent.click(button("全景选角 C5"));
  expect(props.onCorner).toHaveBeenCalledWith(report.groups[4].id);
  const x = (side: string) => Number(button("查看 C 的" + side).getAttribute("cx"));
  const submitted = x("上点");
  expect(submitted).toBeLessThan(300);
  expect(x("下点")).toBeGreaterThan(300);
  fireEvent.focus(button("查看 C 的上点"));
  expect(button("查看 C 的下点").getAttribute("data-active")).toBe("true");
  fireEvent.click(button("首次点击"));
  expect(x("上点")).toBeLessThan(submitted);
  fireEvent.click(button("放大全景"));
  expect(pano().querySelector("image")!.getAttribute("width")).not.toBe("600");
  ui.rerender(<EvidenceMap {...props} person="B" />);
  expect(plan().querySelectorAll("[data-wall]")).toHaveLength(5);
  fireEvent.click(button("返回汇总"));
  expect(props.onPerson).toHaveBeenCalledWith("");
  expect(report).toEqual(snapshot);
});

test("RV4 highlighting follows real adjacency when a person drew a short extra wall", () => {
  const us = [0.08, 0.33, 0.58, 0.83];
  const c = compare(
    [row("A", us), row("B", [0.08, 0.205, 0.33, 0.58, 0.83]), row("C", us)],
    "room",
  );
  const props = scene(c, c.groups[0].id, c.groups[1].id);
  const ui = render(<EvidenceMap {...props} />);
  expect(plan().querySelectorAll('[data-wall][data-active="true"]')).toHaveLength(1);
  expect(pano().querySelectorAll('[data-wall][data-active="true"]')).toHaveLength(1);
  ui.rerender(<EvidenceMap {...props} person="B" />);
  expect(plan().querySelectorAll("[data-wall]")).toHaveLength(5);
  expect(plan().querySelector('[data-wall][data-active="true"]')).toBeNull();
  expect(pano().querySelector('[data-wall][data-active="true"]')).toBeNull();
});

test("RV2 individual-only comparisons do not offer a non-existent summary", () => {
  const us = [0.08, 0.33, 0.58, 0.83];
  const comparison = compare([row("A", us), row("B", us)], "room");
  render(<EvidenceMap {...scene(comparison, undefined, undefined, "B")} />);
  expect(plan().querySelectorAll("[data-wall]")).toHaveLength(4);
  expect(screen.queryByRole("button", { name: "返回汇总" })).toBeNull();
});

test("DR3 a doorway closure is only a dashed plan segment, also when viewing a single response", () => {
  const report = compare(
    ["A", "B", "C"].map((p) => row(p, [0, 0.1, 0.4, 0.5], true)),
    "room",
  );
  const props = scene(report);
  const ui = render(<EvidenceMap {...props} />);
  for (const person of [undefined, "A"]) {
    ui.rerender(<EvidenceMap {...props} person={person} />);
    expect(plan().querySelectorAll("[data-virtual]")).toHaveLength(1);
    expect(plan().querySelectorAll("[data-wall]")).toHaveLength(3);
    expect(pano().querySelectorAll("[data-wall]")).toHaveLength(3);
    expect(pano().querySelector("[data-virtual]")).toBeNull();
  }
});
