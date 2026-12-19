"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { summarize } = require("../interaction-analysis.js");
const { createReport, readReport, evaluationInput } = require("../detection-report.js");
const { assessRisk } = require("../local-risk-assessment.js");

const sample = { id: "lab-1", environmentId: "lab", sampledAt: "2026-01-01T00:00:00Z" };
const end = "2026-01-01T00:00:30Z";
const move = (atMs, x, dx) => ({ type: "mouseMove", atMs, x, y: 5, dx, dy: dx == null ? null : 0 });
const wheel = (atMs, deltaY) => ({ type: "wheel", atMs, deltaX: 0, deltaY, deltaUnit: "css-px" });
function collect({ distance = 160, hold = 2, count = 10 } = {}) {
  const events = [move(0, 0, null)];
  for (let i = 1; i <= 6; i++) events.push(move(100 * i, i % 2 * distance, i % 2 ? distance : -distance));
  events.push(wheel(700, 80), wheel(750, -80));
  let atMs = 1000;
  for (let i = 0; i < count; i++) {
    const intervalMs = i % 2 ? 200 : 330;
    atMs += intervalMs;
    events.push({ type: "keyDown", atMs }, { type: "textInput", atMs, intervalMs: i ? intervalMs : null },
      { type: "keyUp", atMs: atMs + hold });
  }
  const { behavior, quality, keyboard, click } = summarize(events);
  return { webdriver: "notObserved", clickIntervals: click.intervals, inputIntervals: keyboard.inputIntervals, quality, behavior };
}

test("连续位移、独立按键和往返滚动仅生成脱敏计数", () => {
  assert.deepEqual(collect().behavior, {
    moves: 6, jumps: 6, presses: 10, briefPresses: 10, wheelUp: 1, wheelDown: 1,
  });
});
test("跨段、静止、按键重叠与长按重复不作为有效配对", () => {
  const events = [move(0, 0, null), move(1, 180, null), move(2, 180, 0),
    ...["keyDown","keyDown","textInput","keyUp","keyUp","keyDown","textInput","keyDown","textInput","keyUp","keyDown","keyUp"]
      .map((type, i) => ({ type, atMs: i + 3 }))];
  assert.deepEqual(summarize(events).behavior, {
    moves: 0, jumps: 0, presses: 0, briefPresses: 0, wheelUp: 0, wheelDown: 0,
  });
});
test("无浏览器声明时可由两类行为独立提示风险，单侧、短样本和降质时保留不确定", () => {
  const evidence = collect();
  const detected = assessRisk(evidence);
  assert.equal(detected.verdict, "riskIndicated");
  assert.equal(detected.version, "local-risk-v2");
  assert.deepEqual(assessRisk({ ...evidence, truth: "human", action: "allow", environmentId: "other" }), detected);
  for (const control of [collect({ distance: 4 }), collect({ hold: 90 }), collect({ count: 2 }),
    { ...evidence, quality: { ...evidence.quality, discardedEvents: 1 } },
    { ...evidence, inputIntervals: { count: 9, min: 0, mean: 150, max: 250 } }]) {
    assert.equal(assessRisk(control).verdict, "uncertain");
    assert.equal(assessRisk(control).score, null);
  }
});
test("新版复算不信任缓存，旧版缺失行为数据不能补造判定", () => {
  const evidence = collect();
  const { report } = createReport(sample, end, evidence);
  assert.equal(report.ruleVersion, "local-risk-v2");
  assert.deepEqual(report.evidence.behavior, evidence.behavior);
  const forged = { ...report, result: { verdict: "uncertain", score: null } };
  assert.equal(readReport(JSON.stringify(forged)).cacheReplaced, true);
  assert.deepEqual(readReport(JSON.stringify(forged)).report, report);
  assert.equal(evaluationInput(forged, "human").detections[0].verdict, "automation");
  const { behavior, ...legacy } = evidence;
  const old = createReport(sample, end, legacy).report;
  assert.equal(old.ruleVersion, "local-risk-v1");
  assert.equal(readReport(JSON.stringify(old)).report.result.verdict, "uncertain");
  for (const bad of [null, { ...behavior, jumps: 7 }, { ...behavior, presses: 1 }, { ...behavior, wheelUp: -1 },
    { ...behavior, presses: 20 }, { ...behavior, raw: "marker" }]) {
    assert.throws(() => readReport(JSON.stringify({ ...report, evidence: { ...evidence, behavior: bad } })));
  }
  assert.throws(() => readReport(JSON.stringify({ ...report, evidence: legacy })));
  assert.throws(() => readReport(JSON.stringify({ ...old, evidence })));
});
