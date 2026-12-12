import { describe, expect, it } from "vitest";
import {
  completeLaunch,
  enqueue,
  errorReport,
  type LaunchContext,
  parseLaunchState,
  parseQueue,
  startLaunch,
  withoutSent,
} from "./model";

const ctx = (now: string): LaunchContext => ({
  now,
  osVersion: "17.5.1",
  runtimeVersion: "1.3.0",
  updateId: "u1",
  isEmbeddedLaunch: false,
});

describe("launch tracking", () => {
  it("owes nothing on a first launch or after a launch that reached its screen", () => {
    const first = startLaunch(null, ctx("t1"));
    expect(first.report).toBeNull();
    const second = startLaunch(completeLaunch(first.state), ctx("t2"));
    expect(second.report).toBeNull();
    expect(second.state.incompleteBefore).toBe(0);
  });

  it("reports a launch that never reached its screen, counting a run of them", () => {
    const first = startLaunch(null, ctx("t1"));
    const second = startLaunch(first.state, ctx("t2"));
    expect(second.report).toMatchObject({
      kind: "incomplete_launch",
      occurredAt: "t1",
      consecutive: 1,
      osVersion: "17.5.1",
    });
    const third = startLaunch(second.state, ctx("t3"));
    expect(third.report).toMatchObject({ occurredAt: "t2", consecutive: 2 });
    expect(startLaunch(completeLaunch(third.state), ctx("t4")).report).toBeNull();
  });

  it("does not report a launch twice when its fatal error was already recorded", () => {
    const first = startLaunch(null, ctx("t1"));
    const next = startLaunch({ ...first.state, fatalRecorded: true }, ctx("t2"));
    expect(next.report).toBeNull();
    expect(next.state.incompleteBefore).toBe(1);
  });

  it("survives a corrupt stored state", () => {
    expect(parseLaunchState("{nope")).toBeNull();
    expect(parseLaunchState(JSON.stringify({ completed: true }))).toBeNull();
    expect(parseLaunchState(JSON.stringify({ startedAt: "t1" }))).toMatchObject({
      completed: false,
      incompleteBefore: 0,
    });
  });
});

describe("errorReport", () => {
  it("keeps name, message and stack, cut to the server's limits", () => {
    const error = new TypeError("x".repeat(900));
    const report = errorReport("fatal", error, ctx("t1"));
    expect(report.name).toBe("TypeError");
    expect(report.message).toHaveLength(500);
    expect(report.stack?.length).toBeLessThanOrEqual(4000);
    expect(report.updateId).toBe("u1");
  });

  it("reports a thrown non-Error", () => {
    expect(errorReport("fatal", "boom", ctx("t1"))).toMatchObject({ message: "boom", name: null });
    expect(errorReport("render", null, ctx("t1"), "in Board")).toMatchObject({
      message: "null",
      componentStack: "in Board",
    });
  });
});

describe("queue", () => {
  const report = (occurredAt: string) => errorReport("fatal", new Error("e"), ctx(occurredAt));

  it("keeps the newest five", () => {
    let queue = parseQueue(null);
    for (let i = 0; i < 7; i++) queue = enqueue(queue, report(`t${i}`));
    expect(queue.map((r) => r.occurredAt)).toEqual(["t2", "t3", "t4", "t5", "t6"]);
  });

  it("drops what was sent and keeps what arrived during the send", () => {
    const sent = [report("t1"), report("t2")];
    const now = [...sent, report("t3")];
    expect(withoutSent(now, sent).map((r) => r.occurredAt)).toEqual(["t3"]);
  });

  it("ignores junk in storage", () => {
    expect(parseQueue('[1, null, {"kind": "fatal"}]')).toEqual([]);
    expect(parseQueue("not json")).toEqual([]);
  });
});
