"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { chromium } = require("playwright");
const example = require("../regression-example.js");
const { compareVersions } = require("../regression.js");

const url = process.env.BOTSCOPE_URL ?? "http://127.0.0.1:3000/";

async function choose(page, side, data) {
  const chooser = page.waitForEvent("filechooser");
  await page.locator(`#choose-${side}`).click();
  await (await chooser).setFiles({
    name: `${side}-synthetic.json`, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)),
  });
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors = [];
    const externalRequests = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      const endpoint = new URL(request.url());
      if (["http:", "https:"].includes(endpoint.protocol) && endpoint.origin !== new URL(url).origin) externalRequests.push(endpoint.href);
    });
    await page.goto(url);
    await page.getByRole("link", { name: "版本对比" }).click();
    await page.getByRole("heading", { name: "离线版本对比" }).waitFor();
    const results = page.locator("#regression-results");
    const exportButton = page.getByRole("button", { name: "导出对比 JSON" });
    assert.ok(await results.isHidden());
    assert.ok(await exportButton.isDisabled());

    await page.getByRole("button", { name: "载入模拟对照" }).click();
    assert.equal(await page.getByText("模拟数据 · 5 条样本", { exact: true }).count(), 2);
    const metric = (name) => page.locator(`#regression-metric-rows [data-metric="${name}"] td`).allTextContents();
    const sharedMetric = (name) => page.locator(`#shared-metric-rows [data-metric="${name}"] td`).allTextContents();
    const consistency = (name) => page.locator(`[data-consistency="${name}"]`).textContent();
    assert.deepEqual(await metric("coverage"), ["80%4 / 5", "80%4 / 5", "0 百分点"]);
    assert.deepEqual(await metric("automatedDetection"), ["50%1 / 2", "100%2 / 2", "+50 百分点"]);
    assert.deepEqual(await metric("falseNegative"), ["50%1 / 2", "0%0 / 2", "-50 百分点"]);
    assert.deepEqual(await metric("falsePositive"), ["50%1 / 2", "50%1 / 2", "0 百分点"]);
    assert.deepEqual(await metric("latency"), ["250 ms4 / 4 条可计算", "270 ms4 / 4 条可计算", "+20 ms"]);
    assert.equal(await consistency("sharedDecisionCoverage"), "60%3 / 5");
    assert.equal(await consistency("agreement"), "33.33%1 / 3");
    assert.deepEqual(await sharedMetric("automatedDetection"), ["100%1 / 1", "100%1 / 1", "0 百分点"]);
    assert.deepEqual(await sharedMetric("falsePositive"), ["50%1 / 2", "50%1 / 2", "0 百分点"]);

    const sampleIds = () => page.locator("#transition-rows .sample-id").allTextContents();
    const sampleRow = (id) => page.locator(`[data-sample-id="${id}"] td`).allTextContents();
    assert.deepEqual(await sampleIds(), ["A1", "A2", "A3", "H1", "H2"]);
    assert.deepEqual(await sampleRow("A1"), ["自动化", "自动化正确检出 · 100 ms", "自动化正确检出 · 100 ms", "明确判定未变", "放行", "拦截", "有变化"]);
    assert.match((await sampleRow("A2")).join(" "), /漏报.*判定不确定.*失去明确判定/);
    assert.match((await sampleRow("A3")).join(" "), /无检测记录.*正确检出.*新增明确判定/);
    const changeFilter = page.getByLabel("筛选样本");
    await changeFilter.selectOption("sharedDecision");
    assert.deepEqual(await sampleIds(), ["A1", "H1", "H2"]);
    for (const [kind, ids] of Object.entries({ fixed: ["H1"], regressed: ["H2"], actionChanged: ["A1", "A3", "H1"], lostDecision: ["A2"] })) {
      await changeFilter.selectOption(kind);
      assert.deepEqual(await sampleIds(), ids);
    }

    const environment = page.getByLabel("环境", { exact: true });
    await environment.selectOption("lab-b");
    await changeFilter.selectOption("fixed");
    assert.deepEqual(await sampleIds(), ["H1"]);
    assert.deepEqual(await metric("automatedDetection"), ["不可用0 / 0", "不可用0 / 0", "不可用"]);
    assert.deepEqual(await metric("latency"), ["350 ms2 / 2 条可计算", "390 ms2 / 2 条可计算", "+40 ms"]);
    assert.equal(await consistency("sharedDecisionCoverage"), "100%2 / 2");
    assert.equal(await consistency("agreement"), "0%0 / 2");
    assert.deepEqual(await sharedMetric("automatedDetection"), ["不可用0 / 0", "不可用0 / 0", "不可用"]);
    await page.getByLabel("基线版本名称（可选）").fill("v1-synthetic");
    await page.getByLabel("候选版本名称（可选）").fill("v2-synthetic");
    const pendingDownload = page.waitForEvent("download");
    await exportButton.click();
    const download = await pendingDownload;
    assert.equal(download.suggestedFilename(), "botscope-regression.json");
    const report = JSON.parse(await readFile(await download.path(), "utf8"));
    assert.equal(report.direction, "candidate-minus-baseline");
    assert.equal(report.reportVersion, 1);
    assert.deepEqual(report.scope, { environmentId: "lab-b", sampleCount: 2 });
    assert.equal(report.versions.baseline.label, "v1-synthetic");
    assert.equal(report.versions.candidate.label, "v2-synthetic");
    assert.deepEqual(report.transitions.rows.map(({ sampleId }) => sampleId), ["H1", "H2"]);
    assert.deepEqual(report.versions.baseline.dataset.samples.map(({ id }) => id), ["H1", "H2"]);
    assert.equal(report.deltas.latency.value, 40);
    assert.ok(!JSON.stringify(report).includes('"events"'));
    const replay = compareVersions(report.versions.baseline.dataset, report.versions.candidate.dataset, report.scope.environmentId);
    assert.deepEqual(report.decisionConsistency, replay.decisionConsistency);
    assert.deepEqual(report.decisionConsistency.sampleIds, ["H1", "H2"]);

    await page.reload();
    await choose(page, "baseline", { reportVersion: 1, dataset: example.baseline, summary: { metrics: { coverage: { value: 0 } } }, outcomes: [] });
    await page.getByText("本地 JSON · 5 条样本", { exact: true }).waitFor();
    assert.ok(await results.isHidden());
    await choose(page, "candidate", example.candidate);
    await results.waitFor();
    assert.deepEqual(await metric("coverage"), ["80%4 / 5", "80%4 / 5", "0 百分点"]);
    assert.equal(await consistency("agreement"), "33.33%1 / 3");

    const mismatch = {
      ...example.candidate,
      samples: example.candidate.samples.filter(({ id }) => id !== "A3"),
      detections: example.candidate.detections.filter(({ sampleId }) => sampleId !== "A3"),
    };
    await choose(page, "candidate", mismatch);
    await page.getByRole("alert").waitFor();
    assert.match(await page.getByRole("alert").textContent(), /候选版缺少 1 条（如 A3）/);
    assert.ok(await results.isHidden());
    assert.ok(await exportButton.isDisabled());
    await choose(page, "candidate", example.candidate);
    await results.waitFor();
    await environment.selectOption("lab-a");
    assert.deepEqual(await metric("falsePositive"), ["不可用0 / 0", "不可用0 / 0", "不可用"]);
    assert.deepEqual(await sampleIds(), ["A1", "A2", "A3"]);
    assert.equal(await consistency("sharedDecisionCoverage"), "33.33%1 / 3");
    assert.equal(await consistency("agreement"), "100%1 / 1");
    await changeFilter.selectOption("sharedDecision");
    assert.deepEqual(await sampleIds(), ["A1"]);

    const actionsOnly = { ...example.baseline, detections: example.baseline.detections.map((record) => ({ ...record, action: "block" })) };
    await choose(page, "candidate", actionsOnly);
    await results.waitFor();
    assert.equal(await consistency("agreement"), "100%4 / 4");
    await changeFilter.selectOption("actionChanged");
    assert.deepEqual(await sampleIds(), ["A1", "A2", "H1", "H2"]);

    await choose(page, "candidate", { ...example.candidate, detections: [{ sampleId: "A3", verdict: "automation" }] });
    await results.waitFor();
    assert.equal(await consistency("sharedDecisionCoverage"), "0%0 / 5");
    assert.equal(await consistency("agreement"), "不可用0 / 0");
    assert.deepEqual(await sharedMetric("falsePositive"), ["不可用0 / 0", "不可用0 / 0", "不可用"]);
    await page.setViewportSize({ width: 375, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375);
    assert.deepEqual(errors, []);
    assert.deepEqual(externalRequests, []);
    console.log("Chromium 本地 HTTP 冒烟通过 · 判定一致率、共同指标、处置差异、零分母、环境筛选、历史导入及导出复算");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
