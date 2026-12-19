"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { chromium } = require("playwright");
const { summarize } = require("../interaction-analysis.js");
const { readSamples } = require("../batch-matching.js");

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
    const context = await browser.newContext({ viewport: { width: 1280, height: 960 }, serviceWorkers: "block" });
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
    const button = (name) => page.getByRole("button", { name, exact: true });
    const exportAnalysis = button("导出行为摘要");
    const result = page.locator("#analysis-result");
    const reading = (name) => result.getByRole("row", { name }).innerText();
    const captureId = page.locator("#capture-id");
    assert.ok(await result.isHidden());
    assert.ok(await exportAnalysis.isDisabled());

    await page.getByLabel("样本真值").selectOption("automation");
    await page.getByLabel("环境标识").fill("analysis-smoke");
    await button("开始采集").click();
    const firstId = await captureId.textContent();
    const practiceBox = await page.locator("#practice-area").boundingBox();
    assert.ok(practiceBox);
    const { x, y } = practiceBox;
    await page.mouse.move(x + 12, y + 12);
    await page.mouse.move(x + 25, y + 22);
    await page.mouse.move(1, 1);
    await page.mouse.move(x + 12, y + 12);
    await button("切换目标状态").click();
    await button("切换目标状态").click();
    await page.getByRole("region", { name: "滚轮练习" }).hover();
    await page.mouse.wheel(0, 80);
    await page.waitForFunction(() => Number(document.getElementById("count-wheel").textContent) > 0);
    await page.mouse.wheel(0, -80);
    await page.waitForFunction(() => Number(document.getElementById("count-wheel").textContent) >= 2);
    await page.getByLabel("键盘练习").pressSequentially("ab");
    assert.ok(await result.isHidden());
    await button("停止").click();
    await result.waitFor();
    assert.match(await reading(/鼠标点击/), /2\s+1 个有效间隔/);
    assert.match(await reading(/键盘与输入/), /按下 2 · 释放 2 · 输入变化 2\s+1 个有效间隔/);
    assert.match(await reading(/滚轮/), /垂直 0 CSS 像素/);
    assert.match(await reading(/滚轮/), /向上 1 次 · 向下 1 次/);
    assert.match(await page.locator("#analysis-quality").textContent(), /排除 0 条异常事件/);

    const raw = await download(page, button("导出交互样本"), `${firstId}-interaction.json`);
    const input = await download(page, button("导出评估输入"), `${firstId}-evaluation.json`);
    const analysis = await download(page, exportAnalysis, `${firstId}-analysis.json`);
    assert.deepEqual(Object.keys(raw.data), ["schemaVersion", "kind", "sample", "units", "durationMs", "counts", "events"]);
    assert.deepEqual(input.data, { schemaVersion: 1, samples: [raw.data.sample], detections: [] });
    for (const file of [raw, input]) assert.deepEqual(readSamples(file.text), [raw.data.sample]);
    const summary = summarize(raw.data.events);
    assert.deepEqual(analysis.data, { schemaVersion: 1, kind: "botscope-interaction-analysis", sampleId: firstId, summary });
    assert.ok(summary.mouse.segments.length >= 2);
    assert.ok(summary.mouse.length > 0);
    assert.equal(await page.locator("#analysis-segment-list li").count(), summary.mouse.segments.length);
    assert.doesNotMatch(analysis.text, /"(?:events|x|y|atMs|key|code|truth|environmentId|sampledAt)"\s*:/);

    await button("开始新一轮").click();
    const secondId = await captureId.textContent();
    assert.notEqual(secondId, firstId);
    assert.ok(await result.isHidden());
    assert.ok(await exportAnalysis.isDisabled());
    assert.equal(await page.locator("#analysis-segment-list li").count(), 0);
    await button("停止").click();
    const empty = await download(page, exportAnalysis, `${secondId}-analysis.json`);
    assert.deepEqual(empty.data.summary, summarize([]));
    assert.match(await reading(/鼠标移动/), /总长度 不可用/);
    await button("清空").click();
    assert.ok(await result.isHidden());
    assert.ok(await exportAnalysis.isDisabled());
    assert.equal(await page.locator("#analysis-rows tr").count(), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpectedRequests, []);
    console.log("本地 HTTP Chromium 冒烟通过 · 摘要显示、摘要复算、旧导出兼容、新一轮与清空隔离");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
