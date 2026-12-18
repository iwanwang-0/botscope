"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { compareVersions, makeReport, readVersion } = require("../regression.js");
const example = require("../regression-example.js");

test("固定对照区分误判变化、判定覆盖变化和处置变化", () => {
  const result = compareVersions(example.baseline, example.candidate);
  assert.deepEqual(result.scope, { environmentId: null, sampleCount: 5 });
  const before = result.baseline.summary.metrics;
  const after = result.candidate.summary.metrics;
  assert.deepEqual(before.coverage, { numerator: 4, denominator: 5, value: 0.8 });
  assert.deepEqual(after.coverage, before.coverage);
  assert.deepEqual(before.falsePositive, { numerator: 1, denominator: 2, value: 0.5 });
  assert.deepEqual(after.falsePositive, before.falsePositive);
  assert.deepEqual(before.automatedDetection, { numerator: 1, denominator: 2, value: 0.5 });
  assert.deepEqual(after.automatedDetection, { numerator: 2, denominator: 2, value: 1 });
  assert.deepEqual(before.falseNegative, { numerator: 1, denominator: 2, value: 0.5 });
  assert.deepEqual(after.falseNegative, { numerator: 0, denominator: 2, value: 0 });
  assert.equal(before.latency.meanMs, 250);
  assert.equal(after.latency.meanMs, 270);
  assert.deepEqual(result.deltas, {
    coverage: { unit: "percentage-point", value: 0 },
    automatedDetection: { unit: "percentage-point", value: 50 },
    falseNegative: { unit: "percentage-point", value: -50 },
    falsePositive: { unit: "percentage-point", value: 0 },
    latency: { unit: "ms", value: 20 },
  });
  assert.deepEqual(result.transitions.counts, { fixed: 1, regressed: 1, unchanged: 1, newlyDecided: 1, lostDecision: 1, bothUndecided: 0 });
  const rows = result.transitions.rows;
  assert.deepEqual(rows.map((row) => [row.sampleId, row.transition]), [
    ["A1", "unchanged"], ["A2", "lostDecision"], ["A3", "newlyDecided"], ["H1", "fixed"], ["H2", "regressed"],
  ]);
  assert.deepEqual(rows[0].baseline, { verdict: "automation", action: "allow", outcome: "truePositive", latencyMs: 100 });
  assert.deepEqual(rows[0].candidate, { verdict: "automation", action: "block", outcome: "truePositive", latencyMs: 100 });
  assert.equal(rows[0].verdictChanged, false);
  assert.equal(rows[0].actionChanged, true);
  assert.equal(rows[0].latencyChanged, false);
  assert.equal(rows[1].candidate.verdict, "uncertain");
  assert.equal(rows[2].baseline.verdict, "noRecord");

  const commonMetrics = {
    automatedDetection: { numerator: 1, denominator: 1, value: 1 },
    falsePositive: { numerator: 1, denominator: 2, value: 0.5 },
  };
  assert.deepEqual(result.decisionConsistency, {
    sampleIds: ["A1", "H1", "H2"],
    sharedDecisionCoverage: { numerator: 3, denominator: 5, value: 0.6 },
    agreement: { numerator: 1, denominator: 3, value: 1 / 3 },
    baseline: commonMetrics,
    candidate: commonMetrics,
    deltas: { automatedDetection: { unit: "percentage-point", value: 0 }, falsePositive: { unit: "percentage-point", value: 0 } },
  });
});

test("同版可完全一致，处置变化和与真值不符均不降低一致率", () => {
  const baseline = example.baseline;
  const repeat = compareVersions(baseline, baseline);
  const actionChanges = {
    ...baseline,
    detections: baseline.detections.map((record) => ({ ...record, action: "block" })),
  };
  const actionsOnly = compareVersions(baseline, actionChanges);
  assert.deepEqual(actionsOnly.decisionConsistency, repeat.decisionConsistency);
  assert.deepEqual(repeat.decisionConsistency.sampleIds, ["A1", "A2", "H1", "H2"]);
  assert.deepEqual(repeat.decisionConsistency.agreement, { numerator: 4, denominator: 4, value: 1 });
  assert.equal(repeat.decisionConsistency.baseline.falsePositive.value, 0.5);
  assert.ok(actionsOnly.transitions.rows.some(({ actionChanged }) => actionChanged));
  assert.ok(actionsOnly.transitions.rows.every(({ verdictChanged }) => !verdictChanged));
});

test("共同真值分母上的差值为候选减基线", () => {
  const candidate = structuredClone(example.candidate);
  candidate.detections.find(({ sampleId }) => sampleId === "A1").verdict = "human";
  candidate.detections.find(({ sampleId }) => sampleId === "H1").verdict = "automation";
  const { decisionConsistency } = compareVersions(example.baseline, candidate);
  assert.equal(decisionConsistency.candidate.automatedDetection.denominator, 1);
  assert.equal(decisionConsistency.candidate.falsePositive.denominator, 2);
  assert.deepEqual(decisionConsistency.deltas, {
    automatedDetection: { unit: "percentage-point", value: -100 },
    falsePositive: { unit: "percentage-point", value: 50 },
  });
});

test("双方各有明确判定但无交集时，一致率和共同样本指标不可用", () => {
  const baseline = { ...example.baseline, detections: [{ sampleId: "A1", verdict: "automation" }, { sampleId: "A2", verdict: "uncertain" }] };
  const candidate = { ...example.candidate, detections: [{ sampleId: "A2", verdict: "automation" }, { sampleId: "A1", action: "allow" }] };
  const result = compareVersions(baseline, candidate);
  assert.equal(result.baseline.summary.metrics.automatedDetection.value, 1);
  assert.equal(result.candidate.summary.metrics.automatedDetection.value, 1);
  assert.equal(result.transitions.counts.fixed, 0);
  assert.equal(result.transitions.counts.regressed, 0);
  const unavailable = { numerator: 0, denominator: 0, value: null };
  assert.deepEqual(result.decisionConsistency, {
    sampleIds: [],
    sharedDecisionCoverage: { numerator: 0, denominator: 5, value: 0 },
    agreement: unavailable,
    baseline: { automatedDetection: unavailable, falsePositive: unavailable },
    candidate: { automatedDetection: unavailable, falsePositive: unavailable },
    deltas: { automatedDetection: { unit: "percentage-point", value: null }, falsePositive: { unit: "percentage-point", value: null } },
  });
});

test("标准评估与历史报告均直接读取 dataset，缓存结果不参与重算", () => {
  const payload = {
    reportVersion: 1, source: "localImport", dataset: example.baseline,
    summary: { totalSamples: 10000, metrics: { coverage: { value: 0 } } },
    outcomes: [{ sampleId: "A1", outcome: "falseNegative", rawEventMarker: "never-copy" }],
  };
  const first = readVersion(JSON.stringify(payload));
  const second = readVersion(JSON.stringify(example.candidate));
  const result = compareVersions(first, second);
  assert.equal(result.baseline.summary.totalSamples, 5);
  assert.equal(result.baseline.summary.metrics.coverage.value, 0.8);
  assert.equal(result.transitions.rows[0].baseline.outcome, "truePositive");
  assert.ok(!JSON.stringify(makeReport(result, "v1", "v2")).includes("never-copy"));
  assert.throws(() => readVersion(JSON.stringify({ ...payload, reportVersion: 2 })), /reportVersion 必须为 1/);
  assert.throws(() => readVersion('{"reportVersion":1}'), /缺少 dataset/);
  assert.throws(() => readVersion('invalidRawMarker'), { message: "文件不是有效的 JSON" });
});

test("样本和日志允许乱序，同一时间点按数值匹配", () => {
  const candidate = structuredClone(example.candidate);
  candidate.samples.reverse();
  candidate.detections.reverse();
  candidate.samples[0].sampledAt = "2026-01-01T09:00:00Z";
  const reordered = compareVersions(example.baseline, candidate);
  const original = compareVersions(example.baseline, example.candidate);
  assert.deepEqual(reordered.transitions, original.transitions);
  assert.deepEqual(reordered.deltas, original.deltas);
  assert.deepEqual(reordered.decisionConsistency, original.decisionConsistency);
});

test("拒绝缺失、多出与重复的 ID，以及样本元数据不一致", () => {
  const candidate = structuredClone(example.candidate);
  candidate.samples[0].id = "H9";
  candidate.detections[0].sampleId = "H9";
  assert.throws(() => compareVersions(example.baseline, candidate), /候选版缺少 1 条（如 H2），候选版多出 1 条（如 H9）/);
  candidate.samples.push(candidate.samples[0]);
  assert.throws(() => compareVersions(example.baseline, candidate), /样本 ID 重复/);

  for (const [field, value, part] of [
    ["truth", "automation", "真值"], ["environmentId", "lab-a", "环境"], ["sampledAt", "2026-01-01T09:00:00.001Z", "采样时间"],
  ]) {
    const conflict = structuredClone(example.candidate);
    conflict.samples[0][field] = value;
    assert.throws(() => compareVersions(example.baseline, conflict, "lab-a"), new RegExp(`H2 的${part}不一致`));
  }
  const invalid = structuredClone(example.candidate);
  invalid.detections.push(invalid.detections[0]);
  assert.throws(() => readVersion(JSON.stringify(invalid)), /重复检测记录/);
});

test("双方未判定保留三个原始状态，缺少有效分母时差值不可用", () => {
  const baseline = { ...example.baseline, detections: [{ sampleId: "A2", verdict: "uncertain" }] };
  const candidate = { ...example.candidate, detections: [{ sampleId: "A1", action: "block" }, { sampleId: "A2" }] };
  const result = compareVersions(baseline, candidate);
  assert.equal(result.transitions.counts.bothUndecided, 5);
  assert.equal(result.transitions.counts.fixed, 0);
  assert.deepEqual(result.transitions.rows.slice(0, 3).map((row) => [row.baseline.verdict, row.candidate.verdict, row.verdictChanged]), [
    ["noRecord", "missingVerdict", true], ["uncertain", "missingVerdict", true], ["noRecord", "noRecord", false],
  ]);
  assert.equal(result.deltas.coverage.value, 0);
  assert.equal(result.deltas.falseNegative.value, null);
  assert.equal(result.deltas.latency.value, null);

  const oneSided = compareVersions(baseline, example.candidate, "lab-a");
  assert.equal(oneSided.baseline.summary.metrics.automatedDetection.denominator, 0);
  assert.equal(oneSided.candidate.summary.metrics.automatedDetection.denominator, 2);
  assert.equal(oneSided.deltas.automatedDetection.value, null);
  assert.equal(oneSided.deltas.latency.value, null);
  const empty = compareVersions({ schemaVersion: 1, samples: [] }, { schemaVersion: 1, samples: [] });
  assert.ok(Object.values(empty.deltas).every(({ value }) => value === null));
  assert.equal(empty.decisionConsistency.sharedDecisionCoverage.value, null);
});

test("环境范围独立重算，导出的两版评估输入可复核相同结果", () => {
  const result = compareVersions(example.baseline, example.candidate, "lab-b");
  assert.deepEqual(result.scope, { environmentId: "lab-b", sampleCount: 2 });
  assert.deepEqual(result.environments, ["lab-a", "lab-b"]);
  assert.equal(result.baseline.summary.metrics.coverage.value, 1);
  assert.equal(result.deltas.automatedDetection.value, null);
  assert.equal(result.deltas.latency.value, 40);
  assert.deepEqual(result.transitions.rows.map(({ sampleId }) => sampleId), ["H1", "H2"]);
  const report = makeReport(result, "release-1", "release-2");
  assert.equal(report.reportVersion, 1);
  assert.equal(report.direction, "candidate-minus-baseline");
  assert.equal(report.versions.candidate.label, "release-2");
  assert.deepEqual(report.deltas, result.deltas);
  assert.deepEqual(report.decisionConsistency.sharedDecisionCoverage, { numerator: 2, denominator: 2, value: 1 });
  assert.deepEqual(report.decisionConsistency.agreement, { numerator: 0, denominator: 2, value: 0 });
  assert.equal(report.decisionConsistency.deltas.automatedDetection.value, null);
  assert.equal(report.decisionConsistency.deltas.falsePositive.value, 0);
  const replay = compareVersions(report.versions.baseline.dataset, report.versions.candidate.dataset, report.scope.environmentId);
  assert.deepEqual(replay.transitions, report.transitions);
  assert.deepEqual(replay.deltas, report.deltas);
  assert.deepEqual(replay.decisionConsistency, report.decisionConsistency);
  const automationLab = compareVersions(example.baseline, example.candidate, "lab-a");
  assert.deepEqual(automationLab.decisionConsistency.sampleIds, ["A1"]);
  assert.deepEqual(automationLab.decisionConsistency.agreement, { numerator: 1, denominator: 1, value: 1 });
  assert.equal(automationLab.decisionConsistency.deltas.falsePositive.value, null);
  assert.throws(() => compareVersions(example.baseline, example.candidate, "lab-c"), /所选环境不在样本中/);
});
