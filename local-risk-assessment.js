"use strict";

const LocalRiskAssessment = (() => {
  const version = "local-risk-v1";
  const environmentStates = ["unchecked", "unavailable", "notObserved", "declared"];
  const minimumIntervals = 3;
  const concentratedSpreadMs = 2;
  const declarationPoints = 55;
  const concentratedChannelPoints = 20;

  function validCount(value) {
    return Number.isSafeInteger(value) && value >= 0;
  }

  function timingEvidence(statistics) {
    if (statistics == null) return { status: "missing", count: 0 };
    const { count, min, mean, max } = statistics;
    if (!validCount(count)) return { status: "invalid", count: null };
    if (count === 0 && min === null && mean === null && max === null) return { status: "missing", count };
    if (count === 0 || ![min, mean, max].every(Number.isFinite) || min < 0 || min > mean || mean > max ||
        (count === 1 && min !== max)) return { status: "invalid", count };
    if (count < minimumIntervals) return { status: "short", count };
    if (min === 0) return { status: "unresolved", count };
    return { status: max - min <= concentratedSpreadMs ? "concentrated" : "variable", count };
  }

  function qualityEvidence(quality) {
    if (quality == null) return { status: "missing" };
    const { discardedEvents, unusableMoveSteps, unusableInputIntervals, overflow } = quality;
    const counts = [discardedEvents, unusableMoveSteps, unusableInputIntervals];
    if (!counts.every(validCount) || typeof overflow !== "boolean") return { status: "invalid" };
    const status = overflow || counts.some((count) => count > 0) ? "degraded" : "usable";
    return { status, discardedEvents, unusableMoveSteps, unusableInputIntervals, overflow };
  }

  function assessRisk(evidence) {
    const { webdriver = "unchecked", clickIntervals, inputIntervals, quality } = evidence ?? {};
    const environment = environmentStates.includes(webdriver) ? webdriver : "unavailable";
    const dataQuality = qualityEvidence(quality);
    const click = timingEvidence(clickIntervals);
    const input = timingEvidence(inputIntervals);
    const observed = { environment, quality: dataQuality, click, input };
    const result = (reason, score = null, verdict = "uncertain") => ({ version, verdict, score, reason, evidence: observed });

    if (dataQuality.status === "missing") return result("noBehaviorSummary");
    const channels = [click.status, input.status];
    if (dataQuality.status !== "usable" || channels.includes("invalid")) return result("poorDataQuality");
    const concentrated = channels.filter((status) => status === "concentrated").length;
    const variable = channels.includes("variable");
    if (concentrated && variable) return result("mixedTiming");
    if (!concentrated && !variable) return result("insufficientTiming");
    if (environment === "unchecked" || environment === "unavailable") return result("environmentUnavailable");

    const timingPoints = concentrated * concentratedChannelPoints;
    if (environment === "declared") {
      const reason = concentrated ? "declarationWithConcentratedTiming" : "declarationWithTiming";
      return result(reason, declarationPoints + timingPoints, "riskIndicated");
    }
    if (concentrated === channels.length) return result("timingOnly", timingPoints);
    return result("insufficientSupport");
  }

  return { assessRisk, version };
})();

if (typeof module !== "undefined" && module.exports) module.exports = LocalRiskAssessment;
