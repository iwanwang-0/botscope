"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { evaluateDataset, evaluateJson } = require("../evaluation.js");
const sampleData = require("../sample-data.js");

test("固定样例的矩阵和分母与手算结果一致", () => {
  const { summary, dataset, outcomes } = evaluateDataset(sampleData);
  assert.equal(summary.totalSamples, 5);
  assert.deepEqual(summary.confusionMatrix, {
    automation: { automation: 1, human: 1, uncertain: 0, missingVerdict: 0, noRecord: 1 },
    human: { automation: 1, human: 1, uncertain: 0, missingVerdict: 0, noRecord: 0 },
  });
  assert.deepEqual(summary.metrics, {
    coverage: { numerator: 4, denominator: 5, value: 0.8 },
    automatedDetection: { numerator: 1, denominator: 2, value: 0.5 },
    falseNegative: { numerator: 1, denominator: 2, value: 0.5 },
    falsePositive: { numerator: 1, denominator: 2, value: 0.5 },
    latency: { count: 4, eligibleCount: 4, totalMs: 800, meanMs: 200 },
  });
  assert.equal(dataset.detections[0].action, "allow");
  assert.deepEqual(outcomes, [
    { sampleId: "SIM-001", outcome: "truePositive", latencyMs: 180 },
    { sampleId: "SIM-002", outcome: "falseNegative", latencyMs: 220 },
    { sampleId: "SIM-003", outcome: "noRecord", latencyMs: null },
    { sampleId: "SIM-004", outcome: "falsePositive", latencyMs: 320 },
    { sampleId: "SIM-005", outcome: "trueNegative", latencyMs: 80 },
  ]);
});

test("检测记录顺序不影响关联，时间统一到毫秒", () => {
  const reordered = structuredClone(sampleData);
  reordered.detections.reverse();
  reordered.samples[0].sampledAt = "2026-01-01T09:00:00Z";
  const report = evaluateJson(`\uFEFF${JSON.stringify(reordered)}`);
  const expected = evaluateDataset(sampleData);
  assert.deepEqual(report.summary, expected.summary);
  assert.deepEqual(report.outcomes, expected.outcomes);
  assert.equal(report.dataset.samples[0].sampledAt, "2026-01-01T09:00:00.000Z");
});

test("不确定、缺失判定和无记录各自计数，处置无法填补判定", () => {
  const input = structuredClone(sampleData);
  input.detections[0].verdict = "uncertain";
  delete input.detections[1].verdict;
  input.detections[1].action = "block";
  delete input.detections[2].decidedAt;
  input.detections[3].decidedAt = input.samples[4].sampledAt;
  const { summary, outcomes } = evaluateDataset(input);
  assert.deepEqual(summary.confusionMatrix.automation,
    { automation: 0, human: 0, uncertain: 1, missingVerdict: 1, noRecord: 1 });
  assert.deepEqual(summary.metrics.coverage, { numerator: 2, denominator: 5, value: 0.4 });
  assert.deepEqual(summary.metrics.automatedDetection, { numerator: 0, denominator: 0, value: null });
  assert.deepEqual(summary.metrics.falseNegative, { numerator: 0, denominator: 0, value: null });
  assert.deepEqual(summary.metrics.falsePositive, { numerator: 1, denominator: 2, value: 0.5 });
  assert.deepEqual(summary.metrics.latency, { count: 1, eligibleCount: 2, totalMs: 0, meanMs: 0 });
  assert.deepEqual(outcomes.map((result) => result.latencyMs), [null, null, null, null, 0]);
});

test("空数据的全部比率不可用，有样本而无检测时覆盖率为零", () => {
  const empty = evaluateDataset({ schemaVersion: 1, samples: [] });
  const { latency, ...ratios } = empty.summary.metrics;
  for (const ratio of Object.values(ratios)) {
    assert.deepEqual(ratio, { numerator: 0, denominator: 0, value: null });
  }
  assert.deepEqual(latency, { count: 0, eligibleCount: 0, totalMs: 0, meanMs: null });
  const noDetection = evaluateDataset({ schemaVersion: 1, samples: sampleData.samples });
  assert.deepEqual(noDetection.summary.metrics.coverage, { numerator: 0, denominator: 5, value: 0 });
  assert.ok(noDetection.outcomes.every((result) => result.outcome === "noRecord"));
});

const invalidInputs = [
  ["版本不受支持", (data) => { data.schemaVersion = 2; }, /schemaVersion/],
  ["样本不是数组", (data) => { data.samples = {}; }, /samples.*数组/],
  ["检测不是数组", (data) => { data.detections = null; }, /detections.*数组/],
  ["样本 ID 重复", (data) => { data.samples.push(data.samples[0]); }, /samples\[5\].id.*重复/],
  ["检测记录重复", (data) => { data.detections.push(data.detections[0]); }, /detections\[4\].sampleId.*重复/],
  ["检测找不到样本", (data) => { data.detections[0].sampleId = "SIM-999"; }, /找不到对应样本/],
  ["环境 ID 非法", (data) => { data.samples[0].environmentId = "lab a"; }, /environmentId/],
  ["判定无法识别", (data) => { data.detections[0].verdict = "unknown"; }, /verdict/],
  ["处置无法识别", (data) => { data.detections[0].action = "automation"; }, /action/],
  ["日期不存在", (data) => { data.samples[0].sampledAt = "2026-02-30T09:00:00Z"; }, /有效的 UTC/],
  ["时间缺少时区", (data) => { data.samples[0].sampledAt = "2026-01-01T09:00:00"; }, /带 Z 的 UTC/],
  ["出现负延迟", (data) => { data.detections[0].decidedAt = "2026-01-01T08:59:59Z"; }, /早于样本时间/],
  ["包含契约之外的字段", (data) => { data.samples[0].rawInput = "syntheticMarker"; }, /数据契约之外/],
];

for (const [name, mutate, message] of invalidInputs) {
  test(`拒绝${name}`, () => {
    const data = structuredClone(sampleData);
    mutate(data);
    assert.throws(() => evaluateDataset(data), message);
  });
}

test("JSON 解析错误不回显输入片段", () => {
  assert.throws(() => evaluateJson("invalidInputMarker"), { message: "文件不是有效的 JSON" });
});
