"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { chromium } = require("playwright");
const { fixtures } = require("./batch-fixtures.cjs");

const url = process.env.BOTSCOPE_URL ?? "http://127.0.0.1:3000/";

async function choose(page, button, documents) {
  const fileChooser = page.waitForEvent("filechooser");
  await button.click();
  await (await fileChooser).setFiles(documents.map((document, index) => ({
    name: `synthetic-${index + 1}.json`,
    mimeType: "application/json",
    buffer: Buffer.from(typeof document === "string" ? document : JSON.stringify(document)),
  })));
}

async function download(page, button, filename) {
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: button, exact: true }).click();
  const file = await downloadPromise;
  assert.equal(file.suggestedFilename(), filename);
  return JSON.parse(await readFile(await file.path(), "utf8"));
}

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage();
    const { raw, truth, logs, expectedIds } = fixtures();
    const pageErrors = [];
    const externalRequests = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("request", (request) => {
      const endpoint = new URL(request.url());
      if (["https:", "http:"].includes(endpoint.protocol) && endpoint.origin !== new URL(url).origin) externalRequests.push(endpoint.href);
    });
    await page.goto(url);
    assert.equal(await page.locator("#coverage .metric-count").textContent(), "4 / 5");
    const singleImport = page.getByRole("button", { name: "导入 JSON", exact: true });
    await choose(page, singleImport, [{ schemaVersion: 1, samples: [truth.samples[3]] }]);
    await page.getByText("本地 JSON", { exact: true }).waitFor();
    const coverage = () => page.locator("#coverage .metric-count").textContent();
    assert.equal(await coverage(), "0 / 1");

    const open = page.getByRole("button", { name: "批量关联", exact: true });
    const dialog = page.getByRole("dialog", { name: "批量关联样本" });
    const samplePicker = dialog.getByRole("button", { name: "选择多个样本 JSON" });
    const logPicker = dialog.getByRole("button", { name: "选择检测日志 JSON" });
    const preview = dialog.getByRole("button", { name: "生成预览" });
    const confirm = dialog.getByRole("button", { name: "确认导入" });
    const close = dialog.getByRole("button", { name: "取消", exact: true });
    const counts = async (...keys) => Promise.all(keys.map((key) => page.locator(`#batch-count-${key}`).textContent()));
    const loadSamples = async () => {
      await choose(page, samplePicker, [raw, truth]);
      await dialog.getByText("已选择 2 个文件 · 5 条样本", { exact: true }).waitFor();
    };
    const loadLogs = async (log) => {
      await choose(page, logPicker, [log]);
      await dialog.getByText(/已选择 1 个文件 · \d+ 条记录/).waitFor();
    };

    await open.click();
    assert.ok(await confirm.isDisabled());
    await dialog.getByRole("button", { name: "载入批量模拟样例" }).click();
    await preview.click();
    assert.deepEqual(await counts("samples", "matched", "noRecord", "orphan"), ["5", "4", "1", "0"]);
    assert.equal(await coverage(), "0 / 1");
    await close.click();
    assert.equal(await coverage(), "0 / 1");

    await open.click();
    await loadSamples();
    await preview.click();
    assert.deepEqual(await counts("samples", "matched", "noRecord", "orphan"), ["5", "0", "5", "0"]);
    await confirm.click();
    assert.equal(await coverage(), "0 / 5");
    assert.equal(await page.locator("#falseNegative .metric-value").textContent(), "不可用");

    await open.click();
    await loadSamples();
    await loadLogs({ ...logs, detections: [{ ...logs.detections[0], sampleId: "SIM-999" }, ...logs.detections.slice(1)] });
    await preview.click();
    assert.deepEqual(await counts("samples", "matched", "noRecord", "orphan"), ["5", "3", "2", "1"]);
    assert.match(await dialog.getByRole("alert").textContent(), /找不到对应样本/);
    assert.ok(await confirm.isDisabled());
    assert.equal(await coverage(), "0 / 5");
    await dialog.getByRole("button", { name: "移除日志" }).click();
    assert.ok(await page.locator("#batch-preview-results").isHidden());
    assert.ok(await confirm.isDisabled());
    await preview.click();
    assert.deepEqual(await counts("matched", "noRecord", "orphan"), ["0", "5", "0"]);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await coverage(), "0 / 5");

    await open.click();
    await choose(page, samplePicker, [raw, raw]);
    await preview.click();
    await dialog.getByRole("alert").waitFor();
    assert.match(await dialog.getByRole("alert").textContent(), /样本 ID 重复/);
    assert.ok(await confirm.isDisabled());
    await loadSamples();
    await choose(page, logPicker, [{ ...logs, detections: [...logs.detections, logs.detections[0]] }]);
    await dialog.getByRole("alert").waitFor();
    assert.match(await dialog.getByRole("alert").textContent(), /重复检测记录/);
    assert.ok(await preview.isDisabled());
    await choose(page, samplePicker, ['{"events": [rawEventMarker]}']);
    await dialog.getByText("样本文件需要修正", { exact: true }).waitFor();
    assert.match(await dialog.getByRole("alert").textContent(), /文件不是有效的 JSON/);
    assert.ok(!(await dialog.getByRole("alert").textContent()).includes("rawEventMarker"));
    await close.click();
    assert.equal(await coverage(), "0 / 5");

    await open.click();
    await loadSamples();
    const partial = structuredClone(logs);
    delete partial.detections[0].verdict;
    partial.detections[1].verdict = "uncertain";
    await loadLogs(partial);
    await preview.click();
    assert.deepEqual(await counts("matched", "decided", "missingVerdict", "uncertain"), ["4", "2", "1", "1"]);
    await loadLogs(logs);
    assert.ok(await page.locator("#batch-preview-results").isHidden());
    assert.ok(await confirm.isDisabled());
    await preview.click();
    assert.deepEqual(await counts("samples", "matched", "noRecord", "orphan"), ["5", "4", "1", "0"]);
    assert.equal(await coverage(), "0 / 5");
    await confirm.click();
    assert.equal(await coverage(), "4 / 5");
    for (const metric of ["automatedDetection", "falseNegative", "falsePositive"]) {
      assert.equal(await page.locator(`#${metric} .metric-count`).textContent(), "1 / 2");
    }
    assert.match(await page.locator("#sample-rows tr").filter({ hasText: "SIM-001" }).textContent(), /正确检出.*放行/);

    const dataset = await download(page, "导出评估输入", "botscope-evaluation.json");
    const report = await download(page, "导出报告", "botscope-report.json");
    assert.equal(report.source, "localImport");
    assert.deepEqual(report.dataset, dataset);
    assert.deepEqual(dataset.samples.map(({ id }) => id), expectedIds);
    assert.deepEqual(Object.keys(dataset), ["schemaVersion", "samples", "detections"]);
    assert.deepEqual(Object.keys(dataset.samples[0]), ["id", "environmentId", "truth", "sampledAt"]);
    assert.ok(!JSON.stringify(report).includes("789.23"));
    assert.ok(!JSON.stringify(report).includes('"events"'));
    await page.getByRole("button", { name: "载入模拟样例", exact: true }).click();
    await page.getByText("模拟数据", { exact: true }).waitFor();
    await choose(page, singleImport, [dataset]);
    await page.getByText("本地 JSON", { exact: true }).waitFor();
    assert.equal(await coverage(), "4 / 5");
    assert.deepEqual(await download(page, "导出报告", "botscope-report.json"), report);
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(externalRequests, []);
    console.log("Chromium 本地 HTTP 冒烟通过 · 批量选择、预览、日志异常、取消、确认、隐私、导出与单文件回读");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
