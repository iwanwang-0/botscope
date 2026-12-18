"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { readWebdriver } = require("../browser-environment.js");

test("仅布尔 true 表示有自动化声明", () => {
  assert.equal(readWebdriver({ webdriver: true }), "declared");
});

test("布尔 false 表示未观察到声明", () => {
  assert.equal(readWebdriver({ webdriver: false }), "notObserved");
});

test("缺失、不支持或类型异常的读数不可用", () => {
  assert.equal(readWebdriver(undefined), "unavailable");
  assert.equal(readWebdriver({}), "unavailable");
  for (const webdriver of [undefined, null, 0, 1, "true", "false", {}]) {
    assert.equal(readWebdriver({ webdriver }), "unavailable");
  }
});

test("读取声明抛出异常时只返回不可用", () => {
  const browserNavigator = { get webdriver() { throw new Error("synthetic-error-detail"); } };
  assert.equal(readWebdriver(browserNavigator), "unavailable");
});

test("无需真值、环境名称或样本 ID，只读取 webdriver 一次", () => {
  const reads = [];
  const browserNavigator = new Proxy({}, {
    get(_target, name) {
      reads.push(name);
      return true;
    },
  });
  assert.equal(readWebdriver(browserNavigator), "declared");
  assert.deepEqual(reads, ["webdriver"]);
});
