"use strict";

const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { chromium } = require("playwright");
const { readReport } = require("../detection-report.js");

const url = new URL(process.env.BOTSCOPE_URL ?? "http://127.0.0.1:3000/");
const marker = "synthetic-practice-marker";
const button = (page, name) => page.getByRole("button", { name, exact: true });

function jsonFile(name, content) {
  return { name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(content)) };
}

async function download(page, name, filename) {
  const pending = page.waitForEvent("download");
  await button(page, name).click();
  const file = await pending;
  assert.equal(file.suggestedFilename(), filename);
  const buffer = await readFile(await file.path());
  const text = buffer.toString("utf8");
  assert.ok(!text.includes(marker));
  assert.doesNotMatch(text, /"(?:events|key|keyCode|code|userAgent|deviceId|cookie|textInput|intervalMs)"\s*:/);
  return { name: filename, mimeType: "application/json", buffer, data: JSON.parse(text) };
}

async function readFileLocally(page, picker, buttonName, { name, mimeType, buffer }) {
  const pending = page.waitForEvent("filechooser");
  await button(picker, buttonName).click();
  await (await pending).setFiles({ name, mimeType, buffer });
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
    const choose = (name, file, picker = page) => readFileLocally(page, picker, name, file);
    const sampling = new URL("sampling.html", url).href;
    await page.goto(sampling);
    assert.equal(await page.evaluate(() => navigator.webdriver), true);
    assert.equal(await page.getByLabel("样本真值", { exact: true }).inputValue(), "");
    await button(page, "开始采集").click();
    const id = await page.locator("#capture-id").textContent();
    assert.match(id, /^INT-[a-f0-9]{32}$/);
    assert.match(await page.locator("#capture-label").textContent(), /未标注/);
    assert.equal(await page.locator("#environment-check-result").textContent(), "有自动化声明");
    for (let index = 0; index < 4; index += 1) await button(page, "切换目标状态").click();
    const practice = page.getByLabel("键盘练习");
    await practice.press("a");
    await practice.fill(marker);
    assert.equal(await practice.inputValue(), marker);
    await button(page, "停止").click();
    assert.equal(await practice.inputValue(), "");
    assert.equal(await page.locator("#risk-verdict").textContent(), "有自动化风险迹象");
    assert.ok(await button(page, "导出交互样本").isDisabled());
    assert.ok(await button(page, "导出评估输入").isDisabled());
    const detection = await download(page, "导出检测报告", `${id}-detection.json`);
    const reviewed = readReport(detection.buffer.toString("utf8"));
    assert.equal(reviewed.report.sample.id, id);
    assert.equal(reviewed.report.sample.environmentId, "local-lab");
    assert.ok(!Object.hasOwn(reviewed.report.sample, "truth"));
    assert.equal(reviewed.report.evidence.webdriver, "declared");
    assert.equal(reviewed.cacheReplaced, false);
    assert.equal(reviewed.report.ruleVersion, "local-risk-v2");
    assert.equal(reviewed.report.evidence.behavior.presses, 1);
    const liveEvidence = await page.locator("#risk-evidence").textContent();
    assert.match(liveEvidence, /鼠标位移/);
    assert.match(liveEvidence, /按键时长/);
    assert.match(liveEvidence, /滚轮方向/);

    await button(page, "清除环境结果").click();
    assert.ok(await page.locator("#risk-result").isHidden());
    assert.ok(await button(page, "导出检测报告").isDisabled());
    await choose("读取检测报告", detection);
    await page.getByText("已用报告证据复算结果。", { exact: true }).waitFor();
    assert.match(await page.locator("#review-verdict").textContent(), /有自动化风险迹象/);
    assert.ok(await button(page, "导出标注评估").isDisabled());
    assert.equal(await page.locator("#review-evidence").textContent(), liveEvidence);

    const { behavior, ...legacy } = detection.data.evidence;
    await choose("读取检测报告", jsonFile("legacy.json", {
      ...detection.data, ruleVersion: "local-risk-v1", evidence: legacy,
    }));
    await page.locator("#review-evidence").getByText("历史报告").waitFor({ timeout: 3500 });
    assert.doesNotMatch(await page.locator("#review-evidence").textContent(), /大幅单步位移/);

    await choose("读取检测报告", jsonFile("unsupported.json", { ...detection.data, ruleVersion: "future" }));
    await page.getByText(/检测规则版本不支持/).waitFor();
    assert.ok(await page.locator("#review-result").isHidden());
    await choose("读取检测报告", jsonFile("forged-cache.json", { ...detection.data, result: { verdict: "uncertain", score: 0, reason: "fake" } }));
    await page.getByText("缓存结果与证据复算不一致，已采用复算结果。", { exact: true }).waitFor();
    const recorded = await page.locator("#review-sample").textContent();
    assert.equal(recorded, `${id} · 采样 ${detection.data.sample.sampledAt} · 评估 ${detection.data.assessedAt}`);
    assert.match(await page.locator("#review-verdict").textContent(), new RegExp(`有自动化风险迹象.*${detection.data.result.score} / 100`));
    const truth = page.getByLabel("独立真值（报告复核）", { exact: true });
    await truth.selectOption("human");
    const human = await download(page, "导出标注评估", `${id}-labeled-evaluation.json`);
    await truth.selectOption("automation");
    const evaluation = await download(page, "导出标注评估", `${id}-labeled-evaluation.json`);
    assert.deepEqual(human.data.samples, [{ ...detection.data.sample, truth: "human" }]);
    assert.deepEqual(evaluation.data.samples, [{ ...detection.data.sample, truth: "automation" }]);
    assert.deepEqual(evaluation.data.detections, [{ sampleId: id, verdict: "automation", action: null, decidedAt: null }]);
    assert.deepEqual(human.data.detections, evaluation.data.detections);
    assert.equal(await page.locator("#review-sample").textContent(), recorded);
    const batchTruth = await download(page, "导出批量真值", `${id}-batch-truth.json`);
    const batchLog = await download(page, "导出批量判定", `${id}-batch-log.json`);

    await page.getByRole("link", { name: "离线评估" }).click();
    const coverage = page.locator("#coverage .metric-count");
    await choose("导入 JSON", evaluation);
    await page.getByText("本地 JSON", { exact: true }).waitFor();
    assert.equal(await coverage.textContent(), "1 / 1");
    assert.match(await page.locator("#sample-rows").textContent(), /正确检出/);
    assert.equal(await page.locator("#latency .metric-value").textContent(), "不可用");

    await button(page, "批量关联").click();
    const dialog = page.getByRole("dialog", { name: "批量关联样本" });
    await choose("选择多个样本 JSON", batchTruth, dialog);
    await choose("选择检测日志 JSON", batchLog, dialog);
    await button(dialog, "生成预览").click();
    assert.equal(await page.locator("#batch-count-matched").textContent(), "1");
    await button(dialog, "确认导入").click();
    assert.equal(await coverage.textContent(), "1 / 1");

    await page.getByRole("link", { name: "版本对比" }).click();
    await choose("导入基线 JSON", evaluation);
    await choose("导入候选 JSON", evaluation);
    await page.locator("#regression-results").waitFor();
    assert.equal(await page.locator('[data-consistency="agreement"]').textContent(), "100%1 / 1");

    await page.goto(sampling);
    await button(page, "开始采集").click();
    await button(page, "停止").click();
    assert.equal(await page.locator("#risk-verdict").textContent(), "不确定");
    assert.equal(await page.locator("#risk-score").textContent(), "分值不可用");
    const emptyId = await page.locator("#capture-id").textContent();
    const empty = await download(page, "导出检测报告", `${emptyId}-detection.json`);
    await choose("读取检测报告", empty);
    await truth.selectOption("automation");
    const uncertain = await download(page, "导出标注评估", `${emptyId}-labeled-evaluation.json`);
    await button(page, "清空").click();
    for (const target of ["#risk-result", "#review-result"]) assert.ok(await page.locator(target).isHidden());
    assert.ok(await button(page, "导出检测报告").isDisabled());
    await page.getByRole("link", { name: "离线评估" }).click();
    await choose("导入 JSON", uncertain);
    await page.getByText("本地 JSON", { exact: true }).waitFor();
    assert.equal(await coverage.textContent(), "0 / 1");
    assert.match(await page.locator("#sample-rows").textContent(), /判定不确定/);
    assert.equal(await page.locator("#falseNegative .metric-value").textContent(), "不可用");

    assert.deepEqual(errors, []);
    assert.deepEqual(unexpectedRequests, []);
    console.log(`本地 Chromium 冒烟通过 · 无标注真实声明 true，合成交互分值 ${detection.data.result.score}，报告复算与单版、批量和回归接线通过`);
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
