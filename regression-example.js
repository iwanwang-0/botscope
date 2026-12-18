"use strict";

const regressionExample = (() => {
  const sampledAt = "2026-01-01T09:00:00.000Z";
  const samples = [
    { id: "A1", environmentId: "lab-a", truth: "automation", sampledAt },
    { id: "A2", environmentId: "lab-a", truth: "automation", sampledAt },
    { id: "A3", environmentId: "lab-a", truth: "automation", sampledAt },
    { id: "H1", environmentId: "lab-b", truth: "human", sampledAt },
    { id: "H2", environmentId: "lab-b", truth: "human", sampledAt },
  ];
  return {
    baseline: {
      schemaVersion: 1,
      samples,
      detections: [
        { sampleId: "A1", verdict: "automation", action: "allow", decidedAt: "2026-01-01T09:00:00.100Z" },
        { sampleId: "A2", verdict: "human", action: "allow", decidedAt: "2026-01-01T09:00:00.200Z" },
        { sampleId: "H1", verdict: "automation", action: "challenge", decidedAt: "2026-01-01T09:00:00.300Z" },
        { sampleId: "H2", verdict: "human", action: "allow", decidedAt: "2026-01-01T09:00:00.400Z" },
      ],
    },
    candidate: {
      schemaVersion: 1,
      samples: [...samples].reverse(),
      detections: [
        { sampleId: "H2", verdict: "automation", action: "allow", decidedAt: "2026-01-01T09:00:00.420Z" },
        { sampleId: "A3", verdict: "automation", action: "allow", decidedAt: "2026-01-01T09:00:00.200Z" },
        { sampleId: "H1", verdict: "human", action: "allow", decidedAt: "2026-01-01T09:00:00.360Z" },
        { sampleId: "A2", verdict: "uncertain", action: "allow" },
        { sampleId: "A1", verdict: "automation", action: "block", decidedAt: "2026-01-01T09:00:00.100Z" },
      ],
    },
  };
})();

if (typeof module !== "undefined" && module.exports) module.exports = regressionExample;
