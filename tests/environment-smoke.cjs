"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { chromium } = require("playwright");
const { readSamples } = require("../batch-matching.js");
const { evaluateJson } = require("../evaluation.js");

const url = new URL(process.env.BOTSCOPE_URL ?? "http://127.0.0.1:3000/");

async function download(page, button, filename) {
  const pending = page.waitForEvent("download");
  await button.click();
  const file = await pending;
  assert.equal(file.suggestedFilename(), filename);
  const text = await readFile(await file.path(), "utf8");
  return { text, data: JSON.parse(text) };
}

async function run() {
  assert.ok(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname), "需要本地 HTTP 地址");
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const unexpectedRequests = [];
    await context.route("**/*", (route) => {
      const request = route.request();
      const target = new URL(request.url());
      if (target.protocol === "blob:" || target.protocol === "data:" ||
          (target.origin === url.origin && request.method() === "GET" && !target.search)) return route.continue();
      unexpectedRequests.push(`${request.method()} ${target.origin}${target.pathname}`);
      return route.abort("blockedbyclient");
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(new URL("sampling.html", url).href);
    assert.equal(await page.evaluate(() => navigator.webdriver), true);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const result = page.locator("#environment-check-result");
    const association = page.locator("#environment-check-sample");
    const truth = page.getByLabel("样本真值");
    const captureId = page.locator("#capture-id");
    const check = button("检查浏览器环境");
    const clearCheck = button("清除环境结果");
    const exportEvidence = button("导出环境证据");

    assert.equal(await result.textContent(), "尚未检查");
    assert.equal(await truth.inputValue(), "");
    await check.click();
    assert.equal(await result.textContent(), "有自动化声明");
    assert.match(await association.textContent(), /未关联样本/);
    assert.ok(await exportEvidence.isDisabled());
    assert.equal(await captureId.textContent(), "");
    assert.equal(await truth.inputValue(), "");
    await clearCheck.click();
    assert.equal(await result.textContent(), "尚未检查");

    await check.click();
    await truth.selectOption("automation");
    await page.getByLabel("环境标识").fill("smoke-lab");
    await button("开始采集").click();
    const firstId = await captureId.textContent();
    assert.match(firstId, /^INT-[a-f0-9]{32}$/);
    assert.equal(await result.textContent(), "尚未检查");
    await button("切换目标状态").click();
    await check.click();
    assert.equal(await association.textContent(), `关联样本 ${firstId}`);
    assert.ok(await exportEvidence.isDisabled());
    await button("停止").click();
    const first = await download(page, exportEvidence, `${firstId}-environment.json`);
    assert.deepEqual(first.data, { schemaVersion: 1, kind: "botscope-environment-evidence", sampleId: firstId, webdriver: "declared" });

    const raw = await download(page, button("导出交互样本"), `${firstId}-interaction.json`);
    const input = await download(page, button("导出评估输入"), `${firstId}-evaluation.json`);
    assert.deepEqual(Object.keys(raw.data), ["schemaVersion", "kind", "sample", "units", "durationMs", "counts", "events"]);
    assert.equal(raw.data.sample.id, firstId);
    assert.deepEqual(input.data, { schemaVersion: 1, samples: [raw.data.sample], detections: [] });
    for (const file of [raw, input]) assert.deepEqual(readSamples(file.text), [raw.data.sample]);
    assert.deepEqual(evaluateJson(input.text).outcomes, [{ sampleId: firstId, outcome: "noRecord", latencyMs: null }]);
    assert.throws(() => readSamples(first.text), /数据契约之外/);

    await button("开始新一轮").click();
    const secondId = await captureId.textContent();
    assert.notEqual(secondId, firstId);
    assert.equal(await result.textContent(), "尚未检查");
    assert.ok(!(await association.textContent()).includes(firstId));
    await button("停止").click();
    assert.ok(await exportEvidence.isDisabled());
    await check.click();
    const second = await download(page, exportEvidence, `${secondId}-environment.json`);
    assert.deepEqual(second.data, { ...first.data, sampleId: secondId });

    await clearCheck.click();
    assert.equal(await captureId.textContent(), secondId);
    assert.ok(await exportEvidence.isDisabled());
    await check.click();
    await button("清空").click();
    assert.equal(await captureId.textContent(), "");
    assert.equal(await result.textContent(), "尚未检查");
    assert.ok(await exportEvidence.isDisabled());
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpectedRequests, []);
    console.log("本地 Chromium 冒烟通过 · navigator.webdriver 真实读数 true，无真值检查、清空、多轮隔离和兼容导出");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
