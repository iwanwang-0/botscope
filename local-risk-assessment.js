"use strict";

const LocalRiskAssessment = (() => {
  const legacyVersion = "local-risk-v1";
  const version = "local-risk-v2";
  const behaviorFields = Object.freeze(["moves", "jumps", "presses", "briefPresses", "wheelUp", "wheelDown"]);
  const environmentStates = ["unchecked", "unavailable", "notObserved", "declared"];
  const minimumIntervals = 3;
  const concentratedSpreadMs = 2;
  const declarationPoints = 55;
  const concentratedChannelPoints = 20;
  const pairedBehaviorPoints = 40;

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

  function validBehavior(counts, inputCount) {
    return counts != null && behaviorFields.every((field) => validCount(counts[field])) &&
      counts.jumps <= counts.moves && counts.briefPresses <= counts.presses &&
      counts.presses <= inputCount + 1;
  }

  function assessRisk(evidence) {
    const { webdriver = "unchecked", clickIntervals, inputIntervals, quality } = evidence ?? {};
    const environment = environmentStates.includes(webdriver) ? webdriver : "unavailable";
    const dataQuality = qualityEvidence(quality);
    const click = timingEvidence(clickIntervals);
    const input = timingEvidence(inputIntervals);
    const observed = { environment, quality: dataQuality, click, input };
    const extended = evidence != null && Object.hasOwn(evidence, "behavior");
    const rule = extended ? version : legacyVersion;
    const result = (reason, score = null, verdict = "uncertain") => ({ version: rule, verdict, score, reason, evidence: observed });

    if (extended) {
      if (!validBehavior(evidence.behavior, input.count)) return result("poorDataQuality");
      observed.behavior = Object.fromEntries(behaviorFields.map((field) => [field, evidence.behavior[field]]));
    }
    if (dataQuality.status === "missing") return result("noBehaviorSummary");
    const channels = [click.status, input.status];
    if (dataQuality.status !== "usable" || channels.includes("invalid")) return result("poorDataQuality");
    const concentrated = channels.filter((status) => status === "concentrated").length;
    const variable = channels.includes("variable");
    if (concentrated && variable) return result("mixedTiming");
    if (!concentrated && !variable) return result("insufficientTiming");
    // Two separate channels must agree. Wheel direction is context only.
    if (extended && environment !== "declared" && ["variable", "concentrated"].includes(input.status)) {
      const { moves, jumps, presses, briefPresses } = observed.behavior;
      const sparsePath = jumps >= 3 && jumps / moves >= 0.5;
      const shortHolds = presses >= 6 && briefPresses / presses >= 0.8 && presses / (input.count + 1) >= 0.8;
      if (sparsePath && shortHolds) return result("pairedBehavior", pairedBehaviorPoints, "riskIndicated");
    }
    if (environment === "unchecked" || environment === "unavailable") return result("environmentUnavailable");

    const timingPoints = concentrated * concentratedChannelPoints;
    if (environment === "declared") {
      const reason = concentrated ? "declarationWithConcentratedTiming" : "declarationWithTiming";
      return result(reason, declarationPoints + timingPoints, "riskIndicated");
    }
    if (concentrated === channels.length) return result("timingOnly", timingPoints);
    return result("insufficientSupport");
  }

  return { assessRisk, version, legacyVersion, behaviorFields };
})();

if (typeof module !== "undefined" && module.exports) module.exports = LocalRiskAssessment;
