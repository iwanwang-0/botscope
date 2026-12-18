"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { chromium } = require("playwright");

const url = process.env.BOTSCOPE_URL ?? "http://127.0.0.1:3000/";
const marker = "synthetictypingmarker";
const labels = ["move", "click", "wheel", "keyboard"];

async function download(page, id, suffix, buttonName) {
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: buttonName, exact: true }).click();
  const file = await pending;
  assert.equal(file.suggestedFilename(), `${id}-${suffix}.json`);
  return JSON.parse(await readFile(await file.path(), "utf8"));
}

async function readCounts(page) {
  const values = await page.locator(".event-counts dd").allTextContents();
  return Object.fromEntries(labels.map((label, index) => [label, Number(values[index])]));
}

async function importJson(page, data) {
  const pending = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "导入 JSON" }).click();
  await (await pending).setFiles({ name: "synthetic.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
    const errors = [];
    const externalRequests = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      const destination = new URL(request.url());
      if (["http:", "https:"].includes(destination.protocol) && destination.origin !== new URL(url).origin) {
        externalRequests.push(destination.href);
      }
    });
    await page.goto(url);
    assert.equal(await page.locator("#coverage .metric-count").textContent(), "4 / 5");
    await page.getByRole("link", { name: "交互采集" }).click();
    await page.getByRole("heading", { name: "交互样本采集" }).waitFor();

    const truth = page.getByLabel("样本真值");
    const environment = page.getByLabel("环境标识");
    const practice = page.getByLabel("键盘练习");
    const clickTarget = page.getByRole("button", { name: "切换目标状态" });
    const wheelRegion = page.getByRole("region", { name: "滚轮练习" });
    const state = page.locator("#capture-state");
    const start = page.getByRole("button", { name: "开始采集", exact: true });
    const restart = page.getByRole("button", { name: "开始新一轮", exact: true });
    const stop = page.getByRole("button", { name: "停止", exact: true });
    const clear = page.getByRole("button", { name: "清空", exact: true });
    const exportInteraction = page.getByRole("button", { name: "导出交互样本", exact: true });
    const zero = { move: 0, click: 0, wheel: 0, keyboard: 0 };

    await clickTarget.click();
    await wheelRegion.hover();
    await page.mouse.wheel(0, 120);
    await practice.pressSequentially("before");
    assert.deepEqual(await readCounts(page), zero);
    assert.ok(await exportInteraction.isDisabled());
    await start.click();
    assert.equal(await state.textContent(), "采集中");
    assert.match(await page.locator("#capture-label").textContent(), /未标注/);
    await clear.click();
    await truth.selectOption("automation");
    await environment.fill("not valid");
    await start.click();
    assert.match(await page.getByRole("alert").textContent(), /环境标识/);
    await environment.fill("synthetic-lab");
    await start.click();
    assert.equal(await state.textContent(), "采集中");
    assert.equal(await practice.inputValue(), "");
    assert.ok(await truth.isDisabled());
    assert.ok(await environment.isDisabled());
    const firstId = await page.locator("#capture-id").textContent();
    assert.match(firstId, /^INT-[a-f0-9]{32}$/);

    await page.getByRole("heading", { name: "交互样本采集" }).click();
    await page.keyboard.type("outside");
    await page.mouse.wheel(0, -60);
    await page.locator("#practice-area").dispatchEvent("pointermove", { pointerType: "mouse", clientX: -5, clientY: -5 });
    await practice.dispatchEvent("keydown", { bubbles: true, key: "Tab" });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    assert.deepEqual(await readCounts(page), zero);

    await clickTarget.click();
    assert.equal(await clickTarget.getAttribute("aria-pressed"), "true");
    await wheelRegion.hover();
    await page.mouse.wheel(0, 160);
    await page.waitForFunction(() => document.getElementById("wheel-practice").scrollTop > 0);
    const pasteBlocked = await practice.evaluate((element) => !element.dispatchEvent(new Event("paste", { bubbles: true, cancelable: true })));
    assert.equal(pasteBlocked, true);
    await practice.pressSequentially(marker);
    await page.waitForFunction(() => Number(document.getElementById("count-keyboard").textContent) >= 60);
    await stop.click();
    assert.equal(await state.textContent(), "已停止");
    assert.equal(await practice.inputValue(), "");
    const stoppedCounts = await readCounts(page);
    assert.ok(Object.values(stoppedCounts).every((count) => count > 0));
    const total = Object.values(stoppedCounts).reduce((sum, count) => sum + count, 0);
    const rows = page.locator("#event-rows tr");
    assert.equal(await rows.count(), 50);
    assert.ok(await page.locator("#track-wheel i").count() > 0);
    await page.getByRole("button", { name: "下一页" }).click();
    assert.match(await page.locator("#event-page").textContent(), /^51–/);
    await page.getByRole("button", { name: "上一页" }).click();
    await practice.pressSequentially("after");
    await clickTarget.click();
    await wheelRegion.hover();
    await page.mouse.wheel(0, -80);
    assert.deepEqual(await readCounts(page), stoppedCounts);

    const report = await download(page, firstId, "interaction", "导出交互样本");
    const input = await download(page, firstId, "evaluation", "导出评估输入");
    assert.equal(report.events.length, total);
    assert.equal(report.kind, "botscope-interaction-sample");
    assert.equal(report.sample.truth, "automation");
    assert.equal(report.sample.environmentId, "synthetic-lab");
    assert.deepEqual(report.counts, stoppedCounts);
    assert.deepEqual(input, { schemaVersion: 1, samples: [report.sample], detections: [] });
    assert.match(report.sample.sampledAt, /^\d{4}-\d{2}-\d{2}T.*Z$/);
    assert.ok(report.events.every((event, index, events) => event.atMs >= (events[index - 1]?.atMs ?? 0) && event.atMs <= report.durationMs));
    const keys = report.events.filter(({ type }) => ["keyDown", "keyUp"].includes(type));
    assert.ok(keys.some(({ type }) => type === "keyDown"));
    assert.ok(keys.some(({ type }) => type === "keyUp"));
    assert.ok(keys.every((event) => Object.keys(event).sort().join() === "atMs,type"));
    const inputs = report.events.filter(({ type }) => type === "textInput");
    assert.equal(inputs.length, marker.length);
    assert.ok(inputs.every((event) => Object.keys(event).sort().join() === "atMs,intervalMs,type"));
    assert.deepEqual(inputs.map((event) => event.intervalMs), inputs.map((event, index) => index === 0 ? null : event.atMs - inputs[index - 1].atMs));
    assert.ok(!JSON.stringify(report).includes(marker));

    await environment.fill("second-lab");
    await restart.click();
    const secondId = await page.locator("#capture-id").textContent();
    assert.notEqual(firstId, secondId);
    assert.deepEqual(await readCounts(page), zero);
    assert.equal(await rows.count(), 0);
    assert.equal(await page.locator("#track-wheel i").count(), 0);
    await stop.click();
    const second = await download(page, secondId, "interaction", "导出交互样本");
    assert.equal(second.sample.environmentId, "second-lab");
    assert.deepEqual(second.events, []);

    await restart.click();
    await clickTarget.click();
    await page.waitForFunction(() => Number(document.getElementById("count-click").textContent) > 0);
    await clear.click();
    await clickTarget.click();
    await practice.pressSequentially("cleared");
    assert.equal(await state.textContent(), "未开始");
    assert.equal(await page.locator("#capture-id").textContent(), "");
    assert.deepEqual(await readCounts(page), zero);
    assert.ok(await exportInteraction.isDisabled());

    await page.setViewportSize({ width: 375, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
    await page.getByRole("link", { name: "离线评估" }).click();
    await importJson(page, input);
    await page.getByText("本地 JSON", { exact: true }).waitFor();
    assert.equal(await page.locator("#coverage .metric-count").textContent(), "0 / 1");
    assert.equal(await page.locator("#falseNegative .metric-value").textContent(), "不可用");
    assert.match(await page.locator("#sample-rows").textContent(), new RegExp(`${firstId}.*无检测记录`));
    await importJson(page, report);
    await page.getByRole("alert").waitFor();
    assert.match(await page.getByRole("alert").textContent(), /包含数据契约之外的字段/);
    assert.equal(await page.locator("#coverage .metric-count").textContent(), "0 / 1");
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
    console.log("Chromium 本地 HTTP 冒烟通过 · 区域边界、四类事件、时间轴、隐私、多轮、清空和评估导入（自动化标注）");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
