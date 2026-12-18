"use strict";

const OfflineRegression = (() => {
  const { parseJson, validateDataset, evaluateDataset, ratio } = typeof module === "undefined" ? BotScope : require("./evaluation.js");
  const direction = "candidate-minus-baseline";
  const transitionKinds = ["fixed", "regressed", "unchanged", "newlyDecided", "lostDecision", "bothUndecided"];

  function readVersion(text) {
    const input = parseJson(text);
    if (input && Object.hasOwn(input, "reportVersion")) {
      if (input.reportVersion !== 1) throw new Error("单版报告的 reportVersion 必须为 1");
      if (!Object.hasOwn(input, "dataset")) throw new Error("单版报告缺少 dataset，请使用离线评估页导出的报告");
      return validateDataset(input.dataset);
    }
    return validateDataset(input);
  }

  function checkSameSamples(baselineSamples, candidateSamples) {
    const baseline = new Map(baselineSamples.map((sample) => [sample.id, sample]));
    const candidate = new Map(candidateSamples.map((sample) => [sample.id, sample]));
    const missing = baselineSamples.filter(({ id }) => !candidate.has(id));
    const extra = candidateSamples.filter(({ id }) => !baseline.has(id));
    if (missing.length || extra.length) {
      const details = [];
      if (missing.length) details.push(`候选版缺少 ${missing.length} 条（如 ${missing[0].id}）`);
      if (extra.length) details.push(`候选版多出 ${extra.length} 条（如 ${extra[0].id}）`);
      throw new Error(`样本 ID 集合不一致。${details.join("，")}。请选择同一批样本`);
    }

    for (const sample of baselineSamples) {
      const other = candidate.get(sample.id);
      const fields = [];
      if (sample.truth !== other.truth) fields.push("真值");
      if (sample.environmentId !== other.environmentId) fields.push("环境");
      if (Date.parse(sample.sampledAt) !== Date.parse(other.sampledAt)) fields.push("采样时间");
      if (fields.length) throw new Error(`样本 ${sample.id} 的${fields.join("、")}不一致。请核对两版的样本元数据`);
    }
  }

  function scopeDataset(dataset, sampleIds) {
    return {
      schemaVersion: dataset.schemaVersion,
      samples: dataset.samples.filter(({ id }) => sampleIds.has(id)),
      detections: dataset.detections.filter(({ sampleId }) => sampleIds.has(sampleId)),
    };
  }

  function resultsBySample({ dataset, outcomes }) {
    const records = new Map(dataset.detections.map((record) => [record.sampleId, record]));
    return new Map(outcomes.map(({ sampleId, outcome, latencyMs }) => {
      const record = records.get(sampleId);
      return [sampleId, {
        verdict: record ? record.verdict ?? "missingVerdict" : "noRecord",
        action: record?.action ?? null,
        outcome,
        latencyMs,
      }];
    }));
  }

  function isDecided(verdict) {
    return verdict === "human" || verdict === "automation";
  }

  function transition(truth, baseline, candidate) {
    if (!isDecided(baseline.verdict)) return isDecided(candidate.verdict) ? "newlyDecided" : "bothUndecided";
    if (!isDecided(candidate.verdict)) return "lostDecision";
    if (baseline.verdict === candidate.verdict) return "unchanged";
    return candidate.verdict === truth ? "fixed" : "regressed";
  }

  function metricDeltas(baseline, candidate) {
    const differences = {};
    for (const [name, first] of Object.entries(baseline)) {
      const isLatency = name === "latency";
      const before = isLatency ? first.meanMs : first.value;
      const after = isLatency ? candidate[name].meanMs : candidate[name].value;
      differences[name] = {
        unit: isLatency ? "ms" : "percentage-point",
        value: before === null || after === null ? null : (after - before) * (isLatency ? 1 : 100),
      };
    }
    return differences;
  }

  function sharedDecisionMetrics(dataset, sampleIds) {
    const { automatedDetection, falsePositive } = evaluateDataset(scopeDataset(dataset, sampleIds)).summary.metrics;
    return { automatedDetection, falsePositive };
  }

  function compareDecisions(rows, baselineDataset, candidateDataset) {
    const shared = rows.filter(({ baseline, candidate }) => isDecided(baseline.verdict) && isDecided(candidate.verdict));
    const sampleIds = new Set(shared.map(({ sampleId }) => sampleId));
    const baseline = sharedDecisionMetrics(baselineDataset, sampleIds);
    const candidate = sharedDecisionMetrics(candidateDataset, sampleIds);
    const agreements = shared.filter(({ verdictChanged }) => !verdictChanged).length;
    return {
      sampleIds: [...sampleIds],
      sharedDecisionCoverage: ratio(shared.length, rows.length),
      agreement: ratio(agreements, shared.length),
      baseline,
      candidate,
      deltas: metricDeltas(baseline, candidate),
    };
  }

  function compareVersions(baselineInput, candidateInput, environmentId = null) {
    const baselineAll = validateDataset(baselineInput);
    const candidateAll = validateDataset(candidateInput);
    checkSameSamples(baselineAll.samples, candidateAll.samples);

    const environments = [...new Set(baselineAll.samples.map((sample) => sample.environmentId))].sort();
    if (environmentId !== null && !environments.includes(environmentId)) throw new Error("所选环境不在样本中");
    const sampleIds = new Set(baselineAll.samples
      .filter((sample) => environmentId === null || sample.environmentId === environmentId)
      .map((sample) => sample.id));
    const baseline = evaluateDataset(scopeDataset(baselineAll, sampleIds));
    const candidate = evaluateDataset(scopeDataset(candidateAll, sampleIds));
    const before = resultsBySample(baseline);
    const after = resultsBySample(candidate);
    const counts = Object.fromEntries(transitionKinds.map((kind) => [kind, 0]));
    const rows = baseline.dataset.samples.map(({ id, truth, environmentId: environment }) => {
      const left = before.get(id);
      const right = after.get(id);
      const kind = transition(truth, left, right);
      counts[kind] += 1;
      return {
        sampleId: id, truth, environmentId: environment, transition: kind,
        baseline: left, candidate: right,
        verdictChanged: left.verdict !== right.verdict,
        actionChanged: left.action !== right.action,
        latencyChanged: left.latencyMs !== right.latencyMs,
      };
    });

    return {
      environments,
      scope: { environmentId, sampleCount: sampleIds.size },
      baseline,
      candidate,
      deltas: metricDeltas(baseline.summary.metrics, candidate.summary.metrics),
      decisionConsistency: compareDecisions(rows, baseline.dataset, candidate.dataset),
      transitions: { counts, rows },
    };
  }

  function makeReport(comparison, baselineLabel, candidateLabel) {
    const { scope, baseline, candidate, deltas, decisionConsistency, transitions } = comparison;
    return {
      kind: "botscope-offline-regression",
      reportVersion: 1,
      direction,
      scope,
      versions: {
        baseline: { label: baselineLabel, dataset: baseline.dataset, summary: baseline.summary },
        candidate: { label: candidateLabel, dataset: candidate.dataset, summary: candidate.summary },
      },
      deltas,
      decisionConsistency,
      transitions,
    };
  }

  return { readVersion, compareVersions, makeReport };
})();

if (typeof module !== "undefined" && module.exports) module.exports = OfflineRegression;
