"use strict";

const DetectionReport = (() => {
  const contracts = typeof module === "undefined" ? BotScope : require("./evaluation.js");
  const risk = typeof module === "undefined" ? LocalRiskAssessment : require("./local-risk-assessment.js");
  const { parseJson, validateDataset, validateFields, validateSampleIdentity, validateTimestamp } = contracts;
  const kind = "botscope-detection-report";
  const schemaVersion = 1;
  const webdriverStates = ["unchecked", "unavailable", "notObserved", "declared"];

  function copyEvidenceFields(value, names, path) {
    if (value === null) return null;
    validateFields(value, names, path);
    return Object.fromEntries(names.map((name) => [name, value[name]]));
  }

  function createReport(sample, assessedAt, evidence) {
    const identity = validateSampleIdentity(sample);
    const time = validateTimestamp(assessedAt, "assessedAt");
    if (Date.parse(time) < Date.parse(identity.sampledAt)) throw new Error("评估时间早于采样时间");
    validateFields(evidence, ["webdriver", "clickIntervals", "inputIntervals", "quality", "behavior"], "evidence");
    if (!webdriverStates.includes(evidence.webdriver)) throw new Error("浏览器声明状态无效");
    const intervals = ["count", "min", "mean", "max"];
    const qualityFields = ["discardedEvents", "unusableMoveSteps", "unusableInputIntervals", "overflow"];
    const sanitized = {
      webdriver: evidence.webdriver,
      clickIntervals: copyEvidenceFields(evidence.clickIntervals, intervals, "clickIntervals"),
      inputIntervals: copyEvidenceFields(evidence.inputIntervals, intervals, "inputIntervals"),
      quality: copyEvidenceFields(evidence.quality, qualityFields, "quality"),
    };
    if (Object.hasOwn(evidence, "behavior")) {
      sanitized.behavior = copyEvidenceFields(evidence.behavior, risk.behaviorFields, "behavior");
    }
    const assessment = risk.assessRisk(sanitized);
    if (Object.hasOwn(evidence, "behavior") && !assessment.evidence.behavior) {
      throw new Error("行为计数无效或与输入统计不一致");
    }
    const { click, input, quality } = assessment.evidence;
    if (click.status === "invalid" || input.status === "invalid" || quality.status === "invalid") {
      throw new Error("行为间隔或数据质量统计无效");
    }

    const { verdict, score, reason } = assessment;
    const report = {
      schemaVersion, kind, ruleVersion: assessment.version, sample: identity, assessedAt: time,
      evidence: sanitized, result: { verdict, score, reason },
    };
    return { report, assessment };
  }

  function reviewReport(input) {
    validateFields(input, ["schemaVersion", "kind", "ruleVersion", "sample", "assessedAt", "evidence", "result"], "检测报告");
    if (input.kind !== kind || input.schemaVersion !== schemaVersion) throw new Error("检测报告类型或格式版本不支持");
    if (![risk.version, risk.legacyVersion].includes(input.ruleVersion)) throw new Error("检测规则版本不支持");
    const review = createReport(input.sample, input.assessedAt, input.evidence);
    if (review.report.ruleVersion !== input.ruleVersion) throw new Error("检测规则版本与证据字段不一致");
    const cached = input.result;
    const calculated = review.report.result;
    const cacheReplaced = cached !== undefined && (cached === null || typeof cached !== "object" || Array.isArray(cached) ||
      Object.keys(cached).length !== Object.keys(calculated).length ||
      Object.entries(calculated).some(([field, value]) => cached[field] !== value));
    return { ...review, cacheReplaced };
  }

  function readReport(text) {
    return reviewReport(parseJson(text));
  }

  function evaluationInput(report, truth) {
    if (truth !== "human" && truth !== "automation") throw new Error("请先关联独立真值");
    const canonical = reviewReport(report).report;
    const sample = { ...canonical.sample, truth };
    const verdict = canonical.result.verdict === "riskIndicated" ? "automation" : "uncertain";
    return validateDataset({ schemaVersion: 1, samples: [sample], detections: [{ sampleId: sample.id, verdict }] });
  }

  return { createReport, readReport, evaluationInput };
})();

if (typeof module !== "undefined" && module.exports) module.exports = DetectionReport;
