"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { chromium } = require("playwright");
const { createReport, readReport, evaluationInput } = require("../detection-report.js");

const url = new URL(process.env.BOTSCOPE_URL ?? "http://127.0.0.1:3000/");
const timestamp = "2026-01-01T00:00:00.000Z";
const assessedAt = "2026-01-01T00:00:01.000Z";
const usableQuality = { discardedEvents: 0, unusableMoveSteps: 0, unusableInputIntervals: 0, overflow: false };
const supported = { webdriver: "declared", clickIntervals: { count: 3, min: 30, mean: 50, max: 70 }, inputIntervals: null, quality: usableQuality };
const short = { ...supported, clickIntervals: { count: 1, min: 30, mean: 30, max: 30 } };
const absent = { webdriver: "unchecked", clickIntervals: null, inputIntervals: null, quality: null };
const cases = [
  { id: "A-KEEP", truth: "automation", baseline: supported, candidate: supported },
  { id: "A-LOST", truth: "automation", baseline: supported, candidate: short },
  { id: "A-NEW", truth: "automation", baseline: short, candidate: supported },
  { id: "H-LOST", truth: "human", baseline: supported, candidate: absent },
  { id: "A-NONE", truth: "automation", baseline: absent, candidate: short },
];

function fixedDataset(side, rows) {
  const samples = [];
  const detections = [];
  for (const row of rows) {
    const { id, truth } = row;
    const { report } = createReport({ id, sampledAt: timestamp, environmentId: "fixed-comparison" }, assessedAt, row[side]);
    const reviewed = readReport(JSON.stringify(report)).report;
    const labeled = evaluationInput(reviewed, truth);
    samples.push(labeled.samples[0]);
    detections.push(labeled.detections[0]);
  }
  return { schemaVersion: 1, samples, detections };
}

async function choose(page, name, dataset) {
  const pending = page.waitForEvent("filechooser");
  await page.getByRole("button", { name, exact: true }).click();
  await (await pending).setFiles({ name: "fixed-evaluation.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(dataset)) });
}

async function run() {
  assert.ok(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname), "需要本地 HTTP 地址");
  const baseline = fixedDataset("baseline", cases);
  const candidate = fixedDataset("candidate", [...cases].reverse());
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
    await page.goto(new URL("regression.html", url).href);
    await choose(page, "导入基线 JSON", baseline);
    await choose(page, "导入候选 JSON", candidate);
    await page.locator("#regression-results").waitFor();
    const metric = (name) => page.locator(`#regression-metric-rows [data-metric="${name}"] td`).allTextContents();
    assert.deepEqual(await metric("coverage"), ["60%3 / 5", "40%2 / 5", "-20 百分点"]);
    assert.deepEqual(await metric("automatedDetection"), ["100%2 / 2", "100%2 / 2", "0 百分点"]);
    assert.deepEqual(await metric("falseNegative"), ["0%0 / 2", "0%0 / 2", "0 百分点"]);
    assert.deepEqual(await metric("falsePositive"), ["100%1 / 1", "不可用0 / 0", "不可用"]);
    assert.deepEqual(await metric("latency"), ["不可用0 / 3 条可计算", "不可用0 / 2 条可计算", "不可用"]);
    assert.equal(await page.locator('[data-consistency="sharedDecisionCoverage"]').textContent(), "20%1 / 5");
    assert.equal(await page.locator('[data-consistency="agreement"]').textContent(), "100%1 / 1");

    const filter = page.getByLabel("筛选样本");
    for (const [category, ids] of Object.entries({
      lostDecision: ["A-LOST", "H-LOST"], newlyDecided: ["A-NEW"], bothUndecided: ["A-NONE"], sharedDecision: ["A-KEEP"], fixed: [], regressed: [],
    })) {
      await filter.selectOption(category);
      assert.deepEqual(await page.locator("#transition-rows .sample-id").allTextContents(), ids);
    }

    const pending = page.waitForEvent("download");
    await page.getByRole("button", { name: "导出对比 JSON" }).click();
    const file = await pending;
    const text = await readFile(await file.path(), "utf8");
    assert.doesNotMatch(text, /"(?:events|key|keyCode|intervalMs|assessedAt)"\s*:/);
    const report = JSON.parse(text);
    assert.deepEqual(report.versions.baseline.dataset, baseline);
    assert.deepEqual(report.versions.candidate.dataset, candidate);
    assert.deepEqual(report.transitions.counts, { fixed: 0, regressed: 0, unchanged: 1, newlyDecided: 1, lostDecision: 2, bothUndecided: 1 });
    assert.deepEqual(report.decisionConsistency.sampleIds, ["A-KEEP"]);
    assert.equal(report.deltas.falsePositive.value, null);
    assert.equal(report.deltas.latency.value, null);
    for (const row of report.transitions.rows) {
      assert.equal(row.actionChanged, false);
      for (const side of ["baseline", "candidate"]) {
        assert.equal(row[side].action, null);
        assert.equal(row[side].latencyMs, null);
      }
    }
    const none = report.transitions.rows.find(({ sampleId }) => sampleId === "A-NONE");
    assert.equal(none.baseline.outcome, "uncertain");
    assert.equal(none.candidate.outcome, "uncertain");
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpectedRequests, []);
    console.log("不同判定 Chromium 验收通过 · 覆盖率 3/5→2/5，共同判定 1/5，一致 1/1，新增 1、失去 2、双方不确定 1，处置与延迟留空");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
