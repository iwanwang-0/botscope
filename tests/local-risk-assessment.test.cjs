"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { summarize } = require("../interaction-analysis.js");
const { assessRisk } = require("../local-risk-assessment.js");

const cleanQuality = { discardedEvents: 0, unusableMoveSteps: 0, unusableInputIntervals: 0, overflow: false };
const concentrated = { count: 3, min: 30, mean: 31, max: 32 };
const variable = { count: 3, min: 30, mean: 50, max: 70 };

test("相同证据可按规则版本复算，摘要改变分值和解释", () => {
  const summary = summarize([0, 30, 61, 93].map((atMs) => ({ type: "click", atMs })));
  const evidence = { webdriver: "declared", clickIntervals: summary.click.intervals, quality: summary.quality };
  const first = assessRisk(evidence);
  assert.deepEqual(assessRisk(JSON.parse(JSON.stringify(evidence))), first);
  assert.equal(first.version, "local-risk-v1");
  assert.equal(first.verdict, "riskIndicated");
  assert.equal(first.score, 75);
  assert.equal(first.reason, "declarationWithConcentratedTiming");
  assert.deepEqual(first.evidence.click, { status: "concentrated", count: 3 });

  const second = assessRisk({ ...evidence, clickIntervals: variable });
  assert.equal(second.verdict, "riskIndicated");
  assert.equal(second.score, 55);
  assert.equal(second.reason, "declarationWithTiming");
  assert.deepEqual(second.evidence.click, { status: "variable", count: 3 });
  assert.equal(assessRisk({ ...evidence, inputIntervals: concentrated }).score, 95);
});

test("改变标注、样本元数据、处置或日志时判定保持一致", () => {
  const evidence = { webdriver: "declared", clickIntervals: variable, inputIntervals: undefined, quality: cleanQuality };
  const before = { ...evidence, truth: "human", sampleId: "A-1", environmentId: "lab-a", sampledAt: "2026-01-01T09:00:00Z", action: "allow" };
  const after = { ...evidence, truth: "automation", sampleId: "B-2", environmentId: "lab-b", sampledAt: "2026-02-01T09:00:00Z", action: "block", detections: [{ verdict: "automation" }] };
  const restricted = new Proxy(after, {
    get(target, property) {
      assert.ok(Object.hasOwn(evidence, property), `意外读取 ${String(property)}`);
      return target[property];
    },
  });
  assert.deepEqual(assessRisk(before), assessRisk(restricted));
  assert.deepEqual(assessRisk(after), assessRisk(evidence));
});

test("区分未检查、不可用、未观察到与有声明，缺少摘要时保留不确定", () => {
  for (const webdriver of ["unchecked", "unavailable", "notObserved", "declared"]) {
    const result = assessRisk({ webdriver });
    assert.equal(result.evidence.environment, webdriver);
    assert.equal(result.verdict, "uncertain");
    assert.equal(result.score, null);
    assert.equal(result.reason, "noBehaviorSummary");
  }
  assert.equal(assessRisk().evidence.environment, "unchecked");
  assert.equal(assessRisk({ webdriver: true }).evidence.environment, "unavailable");
});

test("单通道或未观察到声明的弱证据不能确认身份", () => {
  for (const webdriver of ["unchecked", "unavailable", "notObserved"]) {
    const result = assessRisk({ webdriver, clickIntervals: variable, quality: cleanQuality });
    assert.equal(result.evidence.environment, webdriver);
    assert.equal(result.verdict, "uncertain");
    assert.equal(result.score, null);
    assert.equal(result.reason, webdriver === "notObserved" ? "insufficientSupport" : "environmentUnavailable");
  }
  const timingOnly = assessRisk({ webdriver: "notObserved", clickIntervals: concentrated, inputIntervals: concentrated, quality: cleanQuality });
  assert.equal(timingOnly.verdict, "uncertain");
  assert.equal(timingOnly.score, 40);
  assert.equal(timingOnly.reason, "timingOnly");
});

test("两种节奏线索不一致时暂缓综合判定", () => {
  const mixed = assessRisk({ webdriver: "declared", clickIntervals: concentrated, inputIntervals: variable, quality: cleanQuality });
  assert.equal(mixed.reason, "mixedTiming");
  assert.equal(mixed.verdict, "uncertain");
  assert.equal(mixed.score, null);
  assert.equal(mixed.evidence.click.status, "concentrated");
  assert.equal(mixed.evidence.input.status, "variable");
});

test("质量异常、非有限或矛盾统计、短样本以及零分辨率均不得给分", () => {
  const evidence = { webdriver: "declared", clickIntervals: concentrated, quality: cleanQuality };
  for (const quality of [
    { ...cleanQuality, discardedEvents: 1 }, { ...cleanQuality, unusableMoveSteps: 1 },
    { ...cleanQuality, unusableInputIntervals: 1 }, { ...cleanQuality, overflow: true }, { ...cleanQuality, discardedEvents: NaN },
  ]) {
    const result = assessRisk({ ...evidence, quality });
    assert.equal(result.verdict, "uncertain");
    assert.equal(result.score, null);
    assert.equal(result.reason, "poorDataQuality");
  }
  for (const [clickIntervals, status, reason] of [
    [{ ...concentrated, mean: Infinity }, "invalid", "poorDataQuality"],
    [{ ...concentrated, max: 10 }, "invalid", "poorDataQuality"],
    [{ count: 1, min: 30, mean: 30, max: 30 }, "short", "insufficientTiming"],
    [{ count: 3, min: 0, mean: 0, max: 0 }, "unresolved", "insufficientTiming"],
  ]) {
    const result = assessRisk({ ...evidence, clickIntervals });
    assert.equal(result.evidence.click.status, status);
    assert.equal(result.score, null);
    assert.equal(result.reason, reason);
  }
});
