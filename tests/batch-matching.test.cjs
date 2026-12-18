"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { readSamples, readDetectionLog, preview } = require("../batch-matching.js");
const { evaluateJson } = require("../evaluation.js");
const { fixtures } = require("./batch-fixtures.cjs");

function documents() {
  const { raw, truth, logs, expectedIds } = fixtures();
  const samples = [raw, truth].flatMap((document) => readSamples(JSON.stringify(document)));
  return { samples, detections: readDetectionLog(JSON.stringify(logs)), expectedIds };
}

test("批量混合导出和乱序日志按 ID 关联，沿用离线评估的指标", () => {
  const { samples, detections, expectedIds } = documents();
  assert.equal(detections[0].sampleId, "SIM-005");
  const result = preview(samples, detections);
  assert.equal(result.error, null);
  assert.deepEqual(result.counts, { samples: 5, matched: 4, noRecord: 1, orphan: 0, missingVerdict: 0, uncertain: 0, decided: 4 });
  const { dataset, summary, outcomes } = result.evaluation;
  assert.deepEqual(dataset.samples.map(({ id }) => id), expectedIds);
  assert.equal(dataset.detections.find(({ sampleId }) => sampleId === "SIM-001").action, "allow");
  assert.deepEqual(outcomes.map(({ outcome }) => outcome), ["truePositive", "falseNegative", "noRecord", "falsePositive", "trueNegative"]);
  assert.deepEqual(summary.metrics.coverage, { numerator: 4, denominator: 5, value: 0.8 });
  for (const metric of ["automatedDetection", "falseNegative", "falsePositive"]) {
    assert.deepEqual(summary.metrics[metric], { numerator: 1, denominator: 2, value: 0.5 });
  }
  const serialized = JSON.stringify(dataset);
  assert.ok(!serialized.includes("789.23"));
  assert.deepEqual(evaluateJson(serialized), result.evaluation);
});

test("未选择日志时只有无记录样本，分母规则不变", () => {
  const { samples } = documents();
  const { counts, evaluation } = preview(samples, []);
  assert.deepEqual(counts, { samples: 5, matched: 0, noRecord: 5, orphan: 0, missingVerdict: 0, uncertain: 0, decided: 0 });
  assert.equal(evaluation.summary.metrics.coverage.value, 0);
  assert.equal(evaluation.summary.metrics.falseNegative.value, null);
  assert.ok(evaluation.outcomes.every(({ outcome }) => outcome === "noRecord"));
});

test("匹配数包含缺失和不确定判定，处置不能补齐判定", () => {
  const { samples, detections } = documents();
  detections[0].verdict = undefined;
  detections[0].action = "block";
  detections[1].verdict = "uncertain";
  const { counts, evaluation } = preview(samples, detections);
  assert.deepEqual(counts, { samples: 5, matched: 4, noRecord: 1, orphan: 0, missingVerdict: 1, uncertain: 1, decided: 2 });
  assert.equal(evaluation.summary.metrics.coverage.numerator, 2);
  assert.equal(evaluation.summary.metrics.falsePositive.denominator, 0);
});

test("跨文件重复样本和重复检测都阻止关联", () => {
  const { samples, detections } = documents();
  assert.throws(() => preview([...samples, samples[0]], detections), /样本 ID 重复/);
  assert.throws(() => readDetectionLog(JSON.stringify({ schemaVersion: 1, detections: [...detections, detections[0]] })), /重复检测记录/);
});

test("孤立记录计入预览但不可确认，ID 严格区分大小写", () => {
  const { samples, detections } = documents();
  detections[0].sampleId = detections[0].sampleId.toLowerCase();
  const result = preview(samples, detections);
  assert.equal(result.counts.orphan, 1);
  assert.equal(result.counts.matched, 3);
  assert.equal(result.counts.noRecord, 2);
  assert.equal(result.evaluation, null);
  assert.match(result.error, /detections\[0\].sampleId 找不到对应样本/);
  assert.ok(!result.error.includes(detections[0].sampleId));
});

test("拒绝日志夹带样本、错误版本、非法时间及早于样本的判定", () => {
  const { samples, detections } = documents();
  assert.throws(() => readDetectionLog(JSON.stringify({ schemaVersion: 2, detections })), /schemaVersion/);
  assert.throws(() => readDetectionLog(JSON.stringify({ schemaVersion: 1, samples, detections })), /只接受/);
  assert.throws(() => readDetectionLog('{"schemaVersion":1}'), /detections.*必须是数组/);
  assert.throws(() => readDetectionLog('{"schemaVersion":1,"detections":[{"sampleId":"SIM-005","decidedAt":"2026-02-30T00:00:00Z"}]}'), /有效的 UTC/);
  detections[0].decidedAt = "2026-01-01T00:00:00Z";
  assert.throws(() => preview(samples, detections), /检测时间早于样本时间/);
});

test("样本入口拒绝完整评估、无效元数据和损坏文件，错误不回显原始事件", () => {
  const { raw, truth, logs } = fixtures();
  assert.throws(() => readSamples(JSON.stringify({ ...truth, detections: logs.detections })), /独立日志文件/);
  assert.throws(() => readSamples(JSON.stringify({ ...raw, schemaVersion: 2 })), /schemaVersion/);
  assert.throws(() => readSamples(JSON.stringify({ ...raw, events: {} })), /交互样本封装无效/);
  assert.throws(() => readSamples(JSON.stringify({ ...raw, durationMs: -1 })), /交互样本封装无效/);
  raw.events = [{ rawMarker: "privateEventText" }];
  const expectedSample = { ...raw.sample };
  assert.deepEqual(readSamples(JSON.stringify(raw)), [expectedSample]);
  truth.samples[0].sampledAt = "yesterday";
  assert.throws(() => readSamples(JSON.stringify(truth)), /sampledAt.*UTC/);
  assert.throws(() => readSamples('{"events": [privateEventText]}'), { message: "文件不是有效的 JSON" });
  assert.throws(() => preview([], []), /至少需要一条样本/);
});
