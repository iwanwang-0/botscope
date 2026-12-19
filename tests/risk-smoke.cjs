"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { chromium } = require("playwright");
const { assessRisk } = require("../local-risk-assessment.js");

const url = new URL(process.env.BOTSCOPE_URL ?? "http://127.0.0.1:3000/");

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
    const observedWebdriver = await page.evaluate(() => navigator.webdriver);
    assert.equal(observedWebdriver, true);

    const button = (name) => page.getByRole("button", { name, exact: true });
    const assess = button("执行风险评估");
    const check = button("检查浏览器环境");
    const result = page.locator("#risk-result");
    const score = page.locator("#risk-score");
    const verdict = page.locator("#risk-verdict");
    const evidence = page.locator("#risk-evidence");
    assert.ok(await assess.isDisabled());
    assert.ok(await result.isHidden());

    await page.getByLabel("样本真值").selectOption("automation");
    await page.getByLabel("环境标识").fill("risk-smoke");
    await button("开始采集").click();
    assert.ok(await assess.isDisabled());
    const target = button("切换目标状态");
    for (let index = 0; index < 4; index += 1) await target.click();
    await button("停止").click();
    await assess.click();
    assert.equal(await verdict.textContent(), "不确定");
    assert.equal(await score.textContent(), "分值不可用");
    assert.match(await evidence.textContent(), /尚未检查环境声明/);

    await check.click();
    assert.equal(await page.locator("#environment-check-result").textContent(), "有自动化声明");
    assert.ok(await result.isHidden());
    assert.equal(await evidence.textContent(), "");
    const pending = page.waitForEvent("download");
    await button("导出行为摘要").click();
    const file = await pending;
    const { summary } = JSON.parse(await readFile(await file.path(), "utf8"));
    assert.equal(summary.click.intervals.count, 3);
    const calculated = assessRisk({
      webdriver: "declared", clickIntervals: summary.click.intervals, inputIntervals: summary.keyboard.inputIntervals, quality: summary.quality, behavior: summary.behavior,
    });
    assert.equal(calculated.verdict, "riskIndicated");
    await assess.click();
    assert.equal(await verdict.textContent(), "有自动化风险迹象");
    assert.equal(await score.textContent(), `分值 ${calculated.score} / 100`);
    assert.match(await evidence.textContent(), /有自动化声明/);
    assert.match(await evidence.textContent(), /3 个间隔/);
    assert.match(await evidence.textContent(), /local-risk-v2/);

    await check.click();
    assert.ok(await result.isHidden());
    await assess.click();
    assert.equal(await score.textContent(), `分值 ${calculated.score} / 100`);
    await button("清除环境结果").click();
    assert.ok(await result.isHidden());
    assert.equal(await score.textContent(), "");
    await assess.click();
    assert.equal(await score.textContent(), "分值不可用");

    await button("开始新一轮").click();
    assert.ok(await result.isHidden());
    assert.ok(await assess.isDisabled());
    assert.equal(await evidence.textContent(), "");
    await check.click();
    await button("停止").click();
    await assess.click();
    assert.equal(await verdict.textContent(), "不确定");
    assert.equal(await score.textContent(), "分值不可用");
    assert.match(await page.locator("#risk-reason").textContent(), /数量或时间分辨率不足/);
    await button("清空").click();
    assert.ok(await result.isHidden());
    assert.ok(await assess.isDisabled());
    assert.equal(await verdict.textContent(), "");
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpectedRequests, []);
    console.log(`本地 Chromium 冒烟通过 · 真实 webdriver=${observedWebdriver}，合成交互分值 ${calculated.score}，复算、更新证据和清空隔离通过`);
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
