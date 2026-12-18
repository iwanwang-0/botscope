"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Capture } = require("../interaction-sample.js");
const { evaluateDataset } = require("../evaluation.js");

const sample = { id: "INT-test-1", environmentId: "offline-lab", truth: "automation", sampledAt: "2026-01-01T09:00:00Z" };

test("采集只在主动开始到停止之间发生，清空可中断采集", () => {
  const capture = new Capture();
  assert.equal(capture.status, "idle");
  assert.equal(capture.record("keyDown", 100), false);
  assert.equal(capture.interactionReport(), null);
  capture.start(sample, 200);
  assert.equal(capture.status, "recording");
  assert.equal(capture.evaluationInput(), null);
  assert.equal(capture.record("unknown", 205), false);
  assert.equal(capture.record("keyDown", 210), true);
  capture.stop(230);
  capture.stop(250);
  assert.equal(capture.status, "stopped");
  assert.equal(capture.durationMs, 30);
  assert.equal(capture.record("keyUp", 260), false);
  assert.equal(capture.eventCount, 1);

  capture.start({ ...sample, id: "INT-test-2" }, 300);
  capture.record("keyDown", 310);
  capture.clear();
  capture.stop(320);
  assert.equal(capture.status, "idle");
  assert.equal(capture.sample, null);
  assert.equal(capture.record("keyDown", 330), false);
  assert.equal(capture.interactionReport(), null);
  assert.equal(capture.evaluationInput(), null);
  assert.deepEqual(capture.events(), []);
  assert.deepEqual(capture.counts, { move: 0, click: 0, wheel: 0, keyboard: 0 });
});

test("四类计数、位移重置和键盘时序遵循导出契约", () => {
  const capture = new Capture();
  capture.start(sample, 100);
  capture.record("mouseMove", 101.8, { x: 12.631, y: 7.2, ignored: "synthetic" });
  capture.record("mouseMove", 105, { x: 13.243, y: 7 });
  capture.resetPointer();
  capture.record("mouseMove", 106, { x: 1, y: 19 });
  capture.record("click", 107, { x: 1, y: 19, button: 0 });
  capture.record("wheel", 108, { x: 1, y: 19, deltaX: -1, deltaY: 2, deltaUnit: "line" });
  capture.record("keyDown", 110, { key: "x", code: "KeyX" });
  capture.record("textInput", 110, { data: "synthetic-no-export" });
  capture.record("keyUp", 117, { key: "x", code: "KeyX" });
  capture.record("textInput", 121);
  capture.stop(135);
  const report = capture.interactionReport();
  assert.equal(report.kind, "botscope-interaction-sample");
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.durationMs, 35);
  assert.deepEqual(report.units, { position: "css-px", time: "ms" });
  assert.deepEqual(report.counts, { move: 3, click: 1, wheel: 1, keyboard: 4 });
  assert.deepEqual(report.events, [
    { type: "mouseMove", atMs: 2, x: 12.63, y: 7.2, dx: null, dy: null },
    { type: "mouseMove", atMs: 5, x: 13.24, y: 7, dx: 0.61, dy: -0.2 },
    { type: "mouseMove", atMs: 6, x: 1, y: 19, dx: null, dy: null },
    { type: "click", atMs: 7, x: 1, y: 19 },
    { type: "wheel", atMs: 8, x: 1, y: 19, deltaX: -1, deltaY: 2, deltaUnit: "line" },
    { type: "keyDown", atMs: 10 },
    { type: "textInput", atMs: 10, intervalMs: null },
    { type: "keyUp", atMs: 17 },
    { type: "textInput", atMs: 21, intervalMs: 11 },
  ]);
  assert.deepEqual(capture.events(4, 2), report.events.slice(4, 6));
});

test("每轮标注独立，失败的开始保留上一轮", () => {
  const capture = new Capture();
  const metadata = { ...sample };
  capture.start(metadata, 100);
  metadata.truth = "human";
  assert.throws(() => capture.start(metadata, 108), /请先结束/);
  capture.record("textInput", 112);
  capture.stop(120);
  assert.equal(capture.sample.truth, "automation");
  assert.throws(() => capture.start({ ...metadata, environmentId: "lab invalid" }, 125), /environmentId/);
  assert.equal(capture.sample.id, sample.id);
  assert.equal(capture.eventCount, 1);

  capture.start({ ...metadata, id: "INT-test-2" }, 130);
  capture.record("textInput", 135);
  capture.stop(140);
  assert.equal(capture.sample.id, "INT-test-2");
  assert.equal(capture.sample.truth, "human");
  assert.deepEqual(capture.events(), [{ type: "textInput", atMs: 5, intervalMs: null }]);
});

test("同一 ID 的评估输入保持无检测记录，事件不能误导入", () => {
  const capture = new Capture();
  capture.start(sample, 100);
  capture.record("textInput", 112);
  capture.stop(120);
  const input = capture.evaluationInput();
  assert.deepEqual(input, { schemaVersion: 1, samples: [capture.interactionReport().sample], detections: [] });
  assert.equal(input.samples[0].sampledAt, "2026-01-01T09:00:00.000Z");
  const { summary, outcomes } = evaluateDataset(input);
  assert.deepEqual(outcomes, [{ sampleId: sample.id, outcome: "noRecord", latencyMs: null }]);
  assert.deepEqual(summary.metrics.coverage, { numerator: 0, denominator: 1, value: 0 });
  assert.deepEqual(summary.metrics.falseNegative, { numerator: 0, denominator: 0, value: null });
  assert.throws(() => evaluateDataset(capture.interactionReport()), /数据契约之外/);
});
