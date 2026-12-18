"use strict";

const BatchMatching = (() => {
  const evaluation = typeof module === "undefined" ? BotScope : require("./evaluation.js");
  const { parseJson, validateDataset, validateDetections, evaluateDataset } = evaluation;
  const interactionFields = ["kind", "schemaVersion", "sample", "units", "durationMs", "counts", "events"];

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function readSamples(text) {
    const input = parseJson(text);
    if (input?.kind === "botscope-interaction-sample") {
      if (input.schemaVersion !== 1) throw new Error("交互样本的 schemaVersion 必须为 1");
      if (Object.keys(input).some((key) => !interactionFields.includes(key)) || !Array.isArray(input.events) ||
          input.units?.time !== "ms" || input.units?.position !== "css-px" || !isObject(input.counts) ||
          !Number.isInteger(input.durationMs) || input.durationMs < 0) {
        throw new Error("交互样本封装无效，请使用采集页生成的原始导出文件");
      }
      return validateDataset({ schemaVersion: 1, samples: [input.sample] }).samples;
    }

    if (Array.isArray(input?.detections) && input.detections.length > 0) {
      throw new Error("样本文件只能包含真值和元数据，请将检测记录放在独立日志文件中");
    }
    return validateDataset(input).samples;
  }

  function readDetectionLog(text) {
    const input = parseJson(text);
    if (!isObject(input) || Object.keys(input).some((key) => key !== "schemaVersion" && key !== "detections")) {
      throw new Error("检测日志只接受 schemaVersion 和 detections 字段");
    }
    if (input.schemaVersion !== 1) throw new Error("检测日志的 schemaVersion 必须为 1");
    return validateDetections(input.detections);
  }

  function preview(samples, detections) {
    const validated = validateDataset({ schemaVersion: 1, samples });
    if (validated.samples.length === 0) throw new Error("至少需要一条样本");

    const sampleIds = new Set(validated.samples.map(({ id }) => id));
    const records = validateDetections(detections);
    const counts = { samples: sampleIds.size, matched: 0, noRecord: 0, orphan: 0, missingVerdict: 0, uncertain: 0, decided: 0 };
    let firstOrphan;
    for (const [index, record] of records.entries()) {
      if (!sampleIds.has(record.sampleId)) {
        counts.orphan += 1;
        firstOrphan ??= index;
      } else {
        counts.matched += 1;
        if (record.verdict === null) counts.missingVerdict += 1;
        else if (record.verdict === "uncertain") counts.uncertain += 1;
        else counts.decided += 1;
      }
    }
    counts.noRecord = counts.samples - counts.matched;
    if (counts.orphan > 0) {
      return {
        counts,
        evaluation: null,
        error: `检测日志 detections[${firstOrphan}].sampleId 找不到对应样本，请补齐样本文件或修正日志后重新预览`,
      };
    }

    const matched = evaluateDataset({ ...validated, detections: records });
    return { counts, evaluation: matched, error: null };
  }

  return { readSamples, readDetectionLog, preview };
})();

if (typeof module !== "undefined" && module.exports) module.exports = BatchMatching;
