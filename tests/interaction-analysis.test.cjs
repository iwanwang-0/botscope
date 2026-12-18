"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { summarize } = require("../interaction-analysis.js");
const { Capture } = require("../interaction-sample.js");
const { readSamples } = require("../batch-matching.js");

const move = (atMs, x, y, dx, dy) => ({ type: "mouseMove", atMs, x, y, dx, dy });
const wheel = (atMs, deltaUnit, deltaX, deltaY) => ({ type: "wheel", atMs, deltaUnit, deltaX, deltaY });
const input = (atMs, intervalMs) => ({ type: "textInput", atMs, intervalMs });

test("手算路径分段、各单位滚动量、点击及输入间隔", () => {
  const events = [
    move(0, 0, 0, null, null), move(10, 3, 4, 3, 4),
    move(30, 20, 20, null, null), move(30, 20, 20, 0, 0), move(40, 20, 32, 0, 12),
    move(60, 200, 200, null, null),
    ...[2, 12, 12, 32].map((atMs) => ({ type: "click", atMs })),
    wheel(10, "css-px", 2, -8), wheel(12, "css-px", -2, 3), wheel(14, "line", 0, 3), wheel(15, "page", -1, 0),
    { type: "keyDown", atMs: 3 }, { type: "keyDown", atMs: 4 }, { type: "keyUp", atMs: 5 }, { type: "keyUp", atMs: 6 },
    input(4, null), input(4, 0), input(14, 10),
  ].sort((left, right) => left.atMs - right.atMs);
  const result = summarize(events);
  assert.deepEqual(result.units, { distance: "css-px", interval: "ms" });
  assert.deepEqual(result.mouse, { moveCount: 6, steps: 3, length: 17, segments: [
    { points: 2, steps: 1, length: 5 }, { points: 3, steps: 2, length: 12 }, { points: 1, steps: 0, length: null },
  ] });
  assert.deepEqual(result.click, { count: 4, intervals: { count: 3, min: 0, mean: 10, max: 20 } });
  assert.deepEqual(result.wheel, { count: 4, byUnit: {
    "css-px": { count: 2, deltaX: 0, deltaY: -5 }, line: { count: 1, deltaX: 0, deltaY: 3 }, page: { count: 1, deltaX: -1, deltaY: 0 },
  } });
  assert.deepEqual(result.keyboard, { keyDownCount: 2, keyUpCount: 2, inputCount: 3, inputIntervals: { count: 2, min: 0, mean: 5, max: 10 } });
  assert.deepEqual(result.quality, { discardedEvents: 0, unusableMoveSteps: 0, unusableInputIntervals: 0, overflow: false });
});

test("短样本的缺失与真实零值分别表示", () => {
  const empty = summarize([]);
  assert.deepEqual(empty.mouse, { moveCount: 0, steps: 0, length: null, segments: [] });
  assert.deepEqual(empty.wheel.byUnit.line, { count: 0, deltaX: null, deltaY: null });
  const short = summarize([move(0, 2, 2, null, null), { type: "click", atMs: 0 }, input(0, null)]);
  const missing = { count: 0, min: null, mean: null, max: null };
  assert.equal(short.mouse.length, null);
  assert.deepEqual(short.click.intervals, missing);
  assert.deepEqual(short.keyboard.inputIntervals, missing);
  const zero = summarize([move(0, 2, 2, null, null), move(0, 2, 2, 0, 0), wheel(0, "line", 0, 0)]);
  assert.equal(zero.mouse.length, 0);
  assert.deepEqual(zero.wheel.byUnit.line, { count: 1, deltaX: 0, deltaY: 0 });
  assert.deepEqual(zero.wheel.byUnit.page, { count: 0, deltaX: null, deltaY: null });
});

test("非有限值、错误单位、时间倒退和无效间隔不会进入统计", () => {
  const result = summarize([
    move(1, 1, 1, null, null), move(2, Infinity, 1, 1, 0), move(3, 3, 2, 1, 1), move(4, 3, 5, 0, 3),
    { type: "click", atMs: 5 }, { type: "click", atMs: 4 }, { type: "click", atMs: 6 }, { type: "click", atMs: 6 },
    input(7, null), input(8, -1), input(9), input(10, 1), input(11, Infinity),
    wheel(12, "meters", 1, 2), wheel(13, "css-px", NaN, 2), { type: "keyDown", atMs: Infinity }, null,
  ]);
  assert.equal(result.mouse.moveCount, 3);
  assert.deepEqual(result.mouse.segments, [{ points: 1, steps: 0, length: null }, { points: 2, steps: 1, length: 3 }]);
  assert.deepEqual(result.click, { count: 3, intervals: { count: 1, min: 0, mean: 0, max: 0 } });
  assert.equal(result.keyboard.inputCount, 5);
  assert.deepEqual(result.keyboard.inputIntervals, { count: 1, min: 1, mean: 1, max: 1 });
  assert.equal(result.wheel.count, 0);
  assert.equal(result.keyboard.keyDownCount, 0);
  assert.deepEqual(result.quality, { discardedEvents: 6, unusableMoveSteps: 1, unusableInputIntervals: 3, overflow: false });
});

test("坐标与位移不一致时断开路径，累计数值溢出时标记不可用", () => {
  const max = Number.MAX_VALUE;
  const result = summarize([
    move(0, 1, 1, null, null), move(1, 2, 2, 9, 9), move(2, 2, 3, 0, 1),
    move(3, 0, 0, null, null), move(4, max, 0, max, 0), move(5, 0, 0, -max, 0),
    wheel(6, "line", max, 1), wheel(7, "line", max, 2),
  ]);
  assert.deepEqual(result.mouse.segments, [
    { points: 1, steps: 0, length: null }, { points: 2, steps: 1, length: 1 }, { points: 3, steps: 2, length: null },
  ]);
  assert.equal(result.mouse.length, null);
  assert.deepEqual(result.wheel.byUnit.line, { count: 2, deltaX: null, deltaY: 3 });
  assert.equal(result.quality.unusableMoveSteps, 1);
  assert.equal(result.quality.overflow, true);
});

test("旧交互样本可直接复算，分析仅读取事件所需字段", () => {
  const capture = new Capture();
  capture.start({ id: "INT-OLD", environmentId: "old-lab", truth: "automation", sampledAt: "2026-01-01T09:00:00Z" }, 100);
  capture.record("mouseMove", 101, { x: 2, y: 4 });
  capture.record("mouseMove", 105, { x: 5, y: 8 });
  capture.resetPointer();
  capture.record("mouseMove", 110, { x: 10, y: 8 });
  capture.record("textInput", 111);
  capture.record("textInput", 120);
  capture.stop(130);
  const raw = JSON.stringify(capture.interactionReport());
  const events = JSON.parse(raw).events;
  const protectedEvents = events.map((event) => new Proxy(event, {
    get(target, key) {
      assert.ok(Object.hasOwn(target, key), `意外读取字段 ${String(key)}`);
      return target[key];
    },
  }));
  const result = summarize(protectedEvents);
  assert.equal(result.mouse.length, 5);
  assert.equal(result.mouse.segments.length, 2);
  assert.deepEqual(result.keyboard.inputIntervals, { count: 1, min: 9, mean: 9, max: 9 });
  assert.deepEqual(readSamples(raw), [capture.sample]);
  assert.equal(JSON.stringify(capture.interactionReport()), raw);
});
