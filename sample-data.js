"use strict";

const sampleData = {
  schemaVersion: 1,
  samples: [
    { id: "SIM-001", environmentId: "offline-lab-a", truth: "automation", sampledAt: "2026-01-01T09:00:00.000Z" },
    { id: "SIM-002", environmentId: "offline-lab-a", truth: "automation", sampledAt: "2026-01-01T09:00:01.000Z" },
    { id: "SIM-003", environmentId: "offline-lab-a", truth: "automation", sampledAt: "2026-01-01T09:00:02.000Z" },
    { id: "SIM-004", environmentId: "offline-lab-b", truth: "human", sampledAt: "2026-01-01T09:00:03.000Z" },
    { id: "SIM-005", environmentId: "offline-lab-b", truth: "human", sampledAt: "2026-01-01T09:00:04.000Z" },
  ],
  detections: [
    { sampleId: "SIM-001", verdict: "automation", action: "allow", decidedAt: "2026-01-01T09:00:00.180Z" },
    { sampleId: "SIM-002", verdict: "human", action: "allow", decidedAt: "2026-01-01T09:00:01.220Z" },
    { sampleId: "SIM-004", verdict: "automation", action: "challenge", decidedAt: "2026-01-01T09:00:03.320Z" },
    { sampleId: "SIM-005", verdict: "human", action: "allow", decidedAt: "2026-01-01T09:00:04.080Z" },
  ],
};

if (typeof module !== "undefined" && module.exports) module.exports = sampleData;
