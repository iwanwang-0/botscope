"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createReport, readReport, evaluationInput } = require("../detection-report.js");
const { evaluateDataset } = require("../evaluation.js");
const { Capture } = require("../interaction-sample.js");
const { readSamples, readDetectionLog, preview } = require("../batch-matching.js");
const { compareVersions } = require("../regression.js");

const sample = { id: "INT-TEST", environmentId: "local-lab", sampledAt: "2026-01-01T00:00:00.000Z" };
const assessedAt = "2026-01-01T00:00:01.000Z";
const evidence = {
  webdriver: "declared", clickIntervals: { count: 3, min: 30, mean: 50, max: 70 }, inputIntervals: null,
  quality: { discardedEvents: 0, unusableMoveSteps: 0, unusableInputIntervals: 0, overflow: false },
};

test("脱敏报告保留版本、身份元数据和可复算证据，忽略伪造缓存", () => {
  const created = createReport(sample, assessedAt, evidence);
  assert.deepEqual(created.report, {
    schemaVersion: 1, kind: "botscope-detection-report", ruleVersion: "local-risk-v1", sample, assessedAt, evidence,
    result: { verdict: "riskIndicated", score: 55, reason: "declarationWithTiming" },
  });
  const forged = { ...created.report, result: { verdict: "uncertain", score: 0, reason: "forged" } };
  assert.deepEqual(readReport(JSON.stringify(forged)), { ...created, cacheReplaced: true });
  assert.deepEqual(readReport(JSON.stringify(created.report)), { ...created, cacheReplaced: false });
  delete forged.result;
  assert.deepEqual(readReport(JSON.stringify(forged)), { ...created, cacheReplaced: false });
});

test("报告拒绝未知版本、原始字段、非法统计和冲突时间", () => {
  const { report } = createReport(sample, assessedAt, evidence);
  const cases = [
    [{ ...report, schemaVersion: 8 }, /格式版本不支持/],
    [{ ...report, ruleVersion: "future" }, /规则版本不支持/],
    [{ ...report, events: [{ key: "synthetic" }] }, /数据契约之外/],
    [{ ...report, sample: { ...sample, truth: "human" } }, /数据契约之外/],
    [{ ...report, evidence: { ...evidence, clickIntervals: { ...evidence.clickIntervals, text: "synthetic" } } }, /数据契约之外/],
    [{ ...report, evidence: { ...evidence, clickIntervals: { ...evidence.clickIntervals, mean: 90 } } }, /统计无效/],
    [{ ...report, evidence: { ...evidence, quality: { ...evidence.quality, discardedEvents: -1 } } }, /统计无效/],
    [{ ...report, evidence: { ...evidence, webdriver: true } }, /声明状态无效/],
    [{ ...report, assessedAt: "2025-12-31T23:59:59Z" }, /评估时间早于采样时间/],
  ];
  for (const [bad, error] of cases) assert.throws(() => readReport(JSON.stringify(bad)), error);
  assert.throws(() => readReport('{"evidence":raw-marker}'), { message: "文件不是有效的 JSON" });
});

test("独立真值只改变评估标签，现有单版、批量和回归契约可读", () => {
  const { report } = createReport(sample, assessedAt, evidence);
  assert.throws(() => evaluationInput(report, ""), /请先关联独立真值/);
  const original = JSON.stringify(report);
  const automation = evaluationInput({ ...report, result: { verdict: "uncertain", score: null } }, "automation");
  const human = evaluationInput(report, "human");
  assert.deepEqual(automation.samples, [{ ...sample, truth: "automation" }]);
  assert.deepEqual(human.samples, [{ ...sample, truth: "human" }]);
  assert.deepEqual(automation.detections, [{ sampleId: sample.id, verdict: "automation", action: null, decidedAt: null }]);
  assert.deepEqual(human.detections, automation.detections);
  assert.equal(JSON.stringify(report), original);
  assert.deepEqual(evaluateDataset(automation).outcomes, [{ sampleId: sample.id, outcome: "truePositive", latencyMs: null }]);
  assert.equal(evaluateDataset(human).outcomes[0].outcome, "falsePositive");

  const batchSamples = readSamples(JSON.stringify({ schemaVersion: 1, samples: automation.samples, detections: [] }));
  const batchLogs = readDetectionLog(JSON.stringify({ schemaVersion: 1, detections: automation.detections }));
  const matched = preview(batchSamples, batchLogs).evaluation;
  assert.deepEqual(matched.dataset, automation);
  const comparison = compareVersions(matched.dataset, automation);
  assert.equal(comparison.decisionConsistency.agreement.value, 1);
  assert.equal(comparison.baseline.summary.metrics.latency.meanMs, null);
});

test("证据不足可读回为不确定，标注后未知不计作漏报", () => {
  const { report } = createReport(sample, assessedAt, { webdriver: "unchecked", clickIntervals: null, inputIntervals: null, quality: null });
  assert.equal(report.result.score, null);
  const forged = { ...report, result: { verdict: "riskIndicated", score: 100, reason: "fake" } };
  const reviewed = readReport(JSON.stringify(forged));
  assert.equal(reviewed.cacheReplaced, true);
  assert.equal(reviewed.report.result.score, null);
  const evaluation = evaluateDataset(evaluationInput(forged, "automation"));
  assert.deepEqual(evaluation.outcomes, [{ sampleId: sample.id, outcome: "uncertain", latencyMs: null }]);
  assert.equal(evaluation.summary.metrics.coverage.numerator, 0);
  assert.equal(evaluation.summary.metrics.falseNegative.denominator, 0);
  assert.equal(evaluation.summary.metrics.falseNegative.value, null);
});

test("无标注采集保留身份但不产出旧评估输入，原有标注采集保持可读", () => {
  const capture = new Capture();
  assert.throws(() => capture.start(sample, 0), /truth/);
  capture.start(sample, 0, { unlabeled: true });
  capture.record("click", 1, { x: 1, y: 1 });
  capture.stop(2);
  assert.deepEqual(capture.sample, sample);
  assert.equal(capture.interactionReport(), null);
  assert.equal(capture.evaluationInput(), null);
  capture.start({ ...sample, truth: "human" }, 10);
  capture.stop(12);
  assert.deepEqual(readSamples(JSON.stringify(capture.interactionReport())), [capture.sample]);
  assert.deepEqual(readSamples(JSON.stringify(capture.evaluationInput())), [capture.sample]);
});
