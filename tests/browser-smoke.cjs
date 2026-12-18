"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
const sampleData = require("../sample-data.js");

const url = process.env.BOTSCOPE_URL ?? pathToFileURL(path.resolve(__dirname, "../index.html")).href;

async function importJson(page, dataset) {
  const fileChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "导入 JSON" }).click();
  await (await fileChooser).setFiles({
    name: "synthetic.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(dataset)),
  });
}

async function downloadReport(page) {
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出报告" }).click();
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), "botscope-report.json");
  return JSON.parse(await readFile(await download.path(), "utf8"));
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors = [];
    const externalRequests = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      const requestUrl = new URL(request.url());
      if (["http:", "https:"].includes(requestUrl.protocol) && requestUrl.origin !== new URL(url).origin) {
        externalRequests.push(requestUrl.href);
      }
    });
    await page.goto(url);
    assert.equal(await page.locator("#source-label").textContent(), "模拟数据");
    assert.equal(await page.locator("#coverage .metric-value").textContent(), "80%");
    assert.equal(await page.locator("#coverage .metric-count").textContent(), "4 / 5");
    for (const id of ["automatedDetection", "falseNegative", "falsePositive"]) {
      assert.equal(await page.locator(`#${id} .metric-count`).textContent(), "1 / 2");
    }
    assert.equal(await page.locator("#latency .metric-value").textContent(), "200 ms");
    const rows = page.locator("#sample-rows tr");
    assert.equal(await rows.count(), 5);
    const allowed = rows.filter({ hasText: "SIM-001" });
    assert.match(await allowed.textContent(), /正确检出.*放行/);

    await page.getByRole("button", { name: "误判 2" }).click();
    assert.equal(await rows.count(), 2);
    assert.deepEqual(await rows.locator(".sample-id").allTextContents(), ["SIM-002", "SIM-004"]);
    await page.getByRole("button", { name: "未判定 1" }).click();
    assert.deepEqual(await rows.locator(".sample-id").allTextContents(), ["SIM-003"]);
    const report = await downloadReport(page);
    assert.equal(report.source, "syntheticExample");
    assert.equal(report.outcomes.length, 5);
    assert.equal(report.summary.metrics.coverage.value, 0.8);

    await importJson(page, { ...sampleData, samples: [...sampleData.samples, sampleData.samples[0]] });
    await page.getByRole("alert").waitFor();
    assert.match(await page.getByRole("alert").textContent(), /样本 ID 重复/);
    assert.deepEqual(await rows.locator(".sample-id").allTextContents(), ["SIM-003"]);

    await importJson(page, report.dataset);
    await page.getByText("本地 JSON", { exact: true }).waitFor();
    assert.equal(await rows.count(), 5);
    assert.equal(await page.getByRole("alert").count(), 0);
    const reimported = await downloadReport(page);
    assert.equal(reimported.source, "localImport");
    assert.deepEqual(reimported.dataset, report.dataset);
    assert.deepEqual(reimported.outcomes, report.outcomes);
    assert.deepEqual(reimported.summary, report.summary);

    const unclassified = structuredClone(sampleData);
    unclassified.detections[0].verdict = "uncertain";
    delete unclassified.detections[1].verdict;
    await importJson(page, unclassified);
    await page.getByRole("button", { name: "未判定 3" }).click();
    assert.deepEqual(await rows.locator(".result").allTextContents(), ["判定不确定", "缺失判定", "无检测记录"]);
    for (const category of ["uncertain", "missingVerdict", "noRecord"]) {
      assert.equal(await page.locator(`#count-${category}`).textContent(), "1");
    }

    await importJson(page, { schemaVersion: 1, samples: [] });
    await page.getByText("当前筛选没有样本。", { exact: true }).waitFor();
    assert.deepEqual(await page.locator(".metric-value").allTextContents(), Array(5).fill("不可用"));
    assert.deepEqual(await page.locator(".metric-count").allTextContents(), Array(5).fill("0 / 0"));
    await page.getByRole("button", { name: "载入模拟样例" }).click();
    assert.equal(await rows.count(), 5);

    await page.setViewportSize({ width: 375, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
    assert.ok(await page.locator(".details-scroll").evaluate((el) => el.scrollWidth > el.clientWidth));
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
    console.log("Chromium 冒烟通过 · 样例、指标、筛选、异常导入、报告复核、空数据、窄屏和离线资源");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
