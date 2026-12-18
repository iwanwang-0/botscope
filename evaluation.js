"use strict";

const BotScope = (() => {
  const truths = ["automation", "human"];
  const verdicts = [...truths, "uncertain"];
  const actions = ["allow", "challenge", "block"];
  const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
  const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

  function fail(path, reason) {
    throw new Error(`${path} · ${reason}`);
  }

  function fields(value, allowed, path) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      fail(path, "必须是对象");
    }
    if (Object.keys(value).some((key) => !allowed.includes(key))) {
      fail(path, "包含数据契约之外的字段");
    }
  }

  function array(value, path) {
    if (!Array.isArray(value)) fail(path, "必须是数组");
    return value;
  }

  function identifier(value, path) {
    if (typeof value !== "string" || !identifierPattern.test(value)) {
      fail(path, "需要 1–64 个英文字母、数字或 . _ -，且以字母或数字开头");
    }
    return value;
  }

  function enumValue(value, allowed, path) {
    if (!allowed.includes(value)) fail(path, `允许的值为 ${allowed.join("、")}`);
    return value;
  }

  function timestamp(value, path) {
    if (typeof value !== "string" || !timestampPattern.test(value)) {
      fail(path, "需要带 Z 的 UTC 时间，秒后可带三位毫秒");
    }
    const date = new Date(value);
    const canonical = value.length === 20 ? value.replace("Z", ".000Z") : value;
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== canonical) {
      fail(path, "不是有效的 UTC 时间");
    }
    return canonical;
  }

  function validateSampleIdentity(input, path = "sample") {
    fields(input, ["id", "environmentId", "sampledAt"], path);
    return {
      id: identifier(input.id, `${path}.id`),
      environmentId: identifier(input.environmentId, `${path}.environmentId`),
      sampledAt: timestamp(input.sampledAt, `${path}.sampledAt`),
    };
  }

  function validateDataset(input) {
    fields(input, ["schemaVersion", "samples", "detections"], "数据集");
    if (input.schemaVersion !== 1) fail("schemaVersion", "当前版本为 1");

    const sampleTimes = new Map();
    const samples = array(input.samples, "samples").map((sample, index) => {
      const path = `samples[${index}]`;
      fields(sample, ["id", "environmentId", "truth", "sampledAt"], path);
      const { truth: label, ...identity } = sample;
      const { id, environmentId, sampledAt } = validateSampleIdentity(identity, path);
      if (sampleTimes.has(id)) fail(`${path}.id`, "样本 ID 重复");
      const truth = enumValue(label, truths, `${path}.truth`);
      sampleTimes.set(id, Date.parse(sampledAt));
      return { id, environmentId, truth, sampledAt };
    });

    const records = input.detections === undefined ? [] : input.detections;
    const detections = validateDetections(records, sampleTimes);
    return { schemaVersion: 1, samples, detections };
  }

  function validateDetections(records, sampleTimes = null) {
    const detectionIds = new Set();
    return array(records, "detections").map((record, index) => {
      const path = `detections[${index}]`;
      fields(record, ["sampleId", "verdict", "action", "decidedAt"], path);
      const sampleId = identifier(record.sampleId, `${path}.sampleId`);
      if (sampleTimes !== null && !sampleTimes.has(sampleId)) fail(`${path}.sampleId`, "找不到对应样本");
      if (detectionIds.has(sampleId)) fail(`${path}.sampleId`, "同一样本有重复检测记录");
      detectionIds.add(sampleId);
      const verdict = record.verdict == null ? null : enumValue(record.verdict, verdicts, `${path}.verdict`);
      const action = record.action == null ? null : enumValue(record.action, actions, `${path}.action`);
      const decidedAt = record.decidedAt == null ? null : timestamp(record.decidedAt, `${path}.decidedAt`);
      if (sampleTimes !== null && decidedAt !== null && Date.parse(decidedAt) < sampleTimes.get(sampleId)) {
        fail(`${path}.decidedAt`, "检测时间早于样本时间");
      }
      return { sampleId, verdict, action, decidedAt };
    });
  }

  function parseJson(text) {
    try {
      return JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch {
      throw new Error("文件不是有效的 JSON");
    }
  }

  function evaluateJson(text) {
    return evaluateDataset(parseJson(text));
  }

  function newMatrixRow() {
    return { automation: 0, human: 0, uncertain: 0, missingVerdict: 0, noRecord: 0 };
  }

  function ratio(numerator, denominator) {
    return { numerator, denominator, value: denominator > 0 ? numerator / denominator : null };
  }

  function evaluateDataset(input) {
    const dataset = validateDataset(input);
    const bySample = new Map(dataset.detections.map((record) => [record.sampleId, record]));
    const confusionMatrix = { automation: newMatrixRow(), human: newMatrixRow() };
    const latencies = [];
    const outcomes = dataset.samples.map((sample) => {
      const record = bySample.get(sample.id);
      const prediction = record ? record.verdict ?? "missingVerdict" : "noRecord";
      confusionMatrix[sample.truth][prediction] += 1;

      let outcome = prediction;
      let latencyMs = null;
      if (truths.includes(prediction)) {
        if (prediction === sample.truth) {
          outcome = prediction === "automation" ? "truePositive" : "trueNegative";
        } else {
          outcome = prediction === "automation" ? "falsePositive" : "falseNegative";
        }
        if (record.decidedAt !== null) {
          latencyMs = Date.parse(record.decidedAt) - Date.parse(sample.sampledAt);
          latencies.push(latencyMs);
        }
      }
      return { sampleId: sample.id, outcome, latencyMs };
    });

    const automationDecided = confusionMatrix.automation.automation + confusionMatrix.automation.human;
    const humanDecided = confusionMatrix.human.automation + confusionMatrix.human.human;
    const decided = automationDecided + humanDecided;
    const totalLatencyMs = latencies.reduce((sum, latencyMs) => sum + latencyMs, 0);
    const latency = {
      count: latencies.length,
      eligibleCount: decided,
      totalMs: totalLatencyMs,
      meanMs: latencies.length > 0 ? totalLatencyMs / latencies.length : null,
    };
    const summary = {
      totalSamples: dataset.samples.length,
      confusionMatrix,
      metrics: {
        coverage: ratio(decided, dataset.samples.length),
        automatedDetection: ratio(confusionMatrix.automation.automation, automationDecided),
        falseNegative: ratio(confusionMatrix.automation.human, automationDecided),
        falsePositive: ratio(confusionMatrix.human.automation, humanDecided),
        latency,
      },
    };
    return { dataset, summary, outcomes };
  }

  return {
    evaluateDataset, evaluateJson, validateDataset, validateDetections, parseJson, ratio,
    validateSampleIdentity, validateFields: fields, validateTimestamp: timestamp,
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = BotScope;
