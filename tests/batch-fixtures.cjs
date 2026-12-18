"use strict";

const example = require("../sample-data.js");
const { Capture } = require("../interaction-sample.js");

function fixtures() {
  const [first, ...remaining] = example.samples;
  const capture = new Capture();
  capture.start(first, 100);
  capture.record("mouseMove", 120, { x: 789.23, y: 37.48 });
  capture.stop(140);
  return {
    raw: capture.interactionReport(),
    truth: { schemaVersion: 1, samples: remaining, detections: [] },
    logs: { schemaVersion: 1, detections: [...example.detections].reverse() },
    expectedIds: example.samples.map(({ id }) => id),
  };
}

module.exports = { fixtures };
