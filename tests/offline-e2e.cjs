"use strict";

const assert = require("node:assert/strict");
const { mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const { compareVersions } = require("../regression.js");

const url = new URL(process.env.BOTSCOPE_URL ?? "http://127.0.0.1:3000/");
const practiceMarker = "synthetic-e2e-practice";
const environment = "e2e-lab";
const paths = new Set([
  "/", "/index.html", "/sampling.html", "/regression.html", "/styles.css", "/sampling.css", "/regression.css",
  "/evaluation.js", "/sample-data.js", "/download-json.js", "/batch-matching.js", "/batch-import.js", "/app.js",
  "/interaction-sample.js", "/browser-environment.js", "/interaction-analysis.js", "/local-risk-assessment.js", "/detection-report.js",
  "/sampling.js", "/regression.js", "/regression-example.js", "/regression-ui.js",
]);

function button(page, name) {
  return page.getByRole("button", { name, exact: true });
}

async function choose(page, picker, files) {
  const pending = page.waitForEvent("filechooser");
  await picker.click();
  await (await pending).setFiles(files);
}

async function download(page, directory, label, name, expectedFilename, interaction = false) {
  const pending = page.waitForEvent("download");
  await button(page, name).click();
  const file = await pending;
  assert.equal(file.suggestedFilename(), expectedFilename);
  const filePath = path.join(directory, `${label}-${expectedFilename}`);
  await file.saveAs(filePath);
  const text = await readFile(filePath, "utf8");
  assert.ok(!text.includes(practiceMarker), `${label} 导出含练习文本`);
  assert.doesNotMatch(text, /"(?:key|code|keyCode|charCode|inputText|data)"\s*:/, `${label} 导出含键值或输入数据字段`);
  if (!interaction) assert.doesNotMatch(text, /"(?:events|intervalMs|textInput|keyDown|keyUp|durationMs)"/, `${label} 导出含原始交互数据`);
  return { path: filePath, data: JSON.parse(text) };
}

async function capture(page, directory) {
  await page.getByRole("link", { name: "交互采集" }).click();
  await page.getByLabel("样本真值").selectOption("automation");
  await page.getByLabel("环境标识").fill(environment);
  await button(page, "开始采集").click();
  const id = await page.locator("#capture-id").textContent();
  assert.match(id, /^INT-[a-f0-9]{32}$/);
  await button(page, "切换目标状态").click();
  const practice = page.getByLabel("键盘练习");
  await practice.pressSequentially(practiceMarker);
  assert.equal(await practice.inputValue(), practiceMarker);
  await button(page, "停止").click();
  assert.equal(await practice.inputValue(), "");

  const raw = await download(page, directory, "capture-raw", "导出交互样本", `${id}-interaction.json`, true);
  const input = await download(page, directory, "capture-input", "导出评估输入", `${id}-evaluation.json`);
  const { events, sample } = raw.data;
  assert.equal(raw.data.kind, "botscope-interaction-sample");
  assert.deepEqual(sample, { id, truth: "automation", environmentId: environment, sampledAt: new Date(sample.sampledAt).toISOString() });
  assert.deepEqual(input.data, { schemaVersion: 1, samples: [sample], detections: [] });
  assert.ok(events.some(({ type }) => type === "click"));
  for (const type of ["keyDown", "keyUp", "textInput"]) {
    const recorded = events.filter((event) => event.type === type);
    assert.equal(recorded.length, practiceMarker.length);
    const fields = type === "textInput" ? ["atMs", "intervalMs", "type"] : ["atMs", "type"];
    for (const event of recorded) assert.deepEqual(Object.keys(event).sort(), fields);
  }
  return raw;
}

async function writeJson(directory, filename, data) {
  const filePath = path.join(directory, filename);
  await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  return filePath;
}

async function fixtures(directory, captured) {
  const sampledAt = "2026-01-01T09:00:00.000Z";
  const autoMissing = { id: "E2E-A-MISSING", environmentId: environment, truth: "automation", sampledAt };
  const autoUncertain = { id: "E2E-A-UNCERTAIN", environmentId: environment, truth: "automation", sampledAt };
  const humanFix = { id: "E2E-H-FIX", environmentId: environment, truth: "human", sampledAt };
  const humanSame = { id: "E2E-H-SAME", environmentId: environment, truth: "human", sampledAt };
  const truth = await writeJson(directory, "extra-truth.json", { schemaVersion: 1, samples: [autoMissing, autoUncertain, humanFix, humanSame] });
  function detection(sample, verdict, action, latencyMs) {
    return { sampleId: sample.id, verdict, action, decidedAt: new Date(Date.parse(sample.sampledAt) + latencyMs).toISOString() };
  }
  const baseline = [
    detection(humanFix, "automation", "challenge", 300), detection(autoUncertain, "human", "allow", 200),
    detection(captured, "automation", "allow", 100), detection(humanSame, "human", "allow", 400),
  ];
  const candidate = [
    detection(humanSame, "human", "allow", 320), detection(autoMissing, "automation", "allow", 400),
    detection(autoUncertain, "uncertain", "block", 120), detection(captured, "automation", "block", 100),
    detection(humanFix, "human", "allow", 240),
  ];
  return {
    truth,
    baseline: await writeJson(directory, "baseline-log.json", { schemaVersion: 1, detections: baseline }),
    candidate: await writeJson(directory, "candidate-log.json", { schemaVersion: 1, detections: candidate }),
  };
}

const expectations = {
  baseline: {
    matched: 4, noRecord: 1, uncertain: 0, automatedDetection: 1, falseNegative: 1, falsePositive: 1, meanMs: 250, action: "放行",
    outcomes: ["noRecord", "falseNegative", "falsePositive", "trueNegative"],
  },
  candidate: {
    matched: 5, noRecord: 0, uncertain: 1, automatedDetection: 2, falseNegative: 0, falsePositive: 0, meanMs: 265, action: "拦截",
    outcomes: ["truePositive", "uncertain", "trueNegative", "trueNegative"],
  },
};

async function assertEvaluationView(page, sample, expected) {
  assert.equal(await page.locator("#coverage .metric-count").textContent(), "4 / 5");
  for (const metric of ["automatedDetection", "falseNegative", "falsePositive"]) {
    assert.equal(await page.locator(`#${metric} .metric-count`).textContent(), `${expected[metric]} / 2`);
  }
  assert.equal(await page.locator("#latency .metric-value").textContent(), `${expected.meanMs} ms`);
  const row = page.locator("#sample-rows tr").filter({ hasText: sample.id });
  const times = await row.locator("time").evaluateAll((nodes) => nodes.map((node) => node.dateTime));
  assert.equal(times[0], sample.sampledAt);
  assert.deepEqual((await row.locator("td").allTextContents()).slice(2, 4), ["正确检出", expected.action]);
}

async function evaluateVersion(page, directory, raw, truthFile, log, version) {
  const expected = expectations[version];
  await button(page, "批量关联").click();
  const dialog = page.getByRole("dialog", { name: "批量关联样本" });
  await choose(page, button(dialog, "选择多个样本 JSON"), [raw.path, truthFile]);
  await choose(page, button(dialog, "选择检测日志 JSON"), log);
  await button(dialog, "生成预览").click();
  for (const [key, count] of Object.entries({ samples: 5, matched: expected.matched, noRecord: expected.noRecord, uncertain: expected.uncertain, decided: 4, orphan: 0 })) {
    assert.equal(await page.locator(`#batch-count-${key}`).textContent(), String(count));
  }
  await button(dialog, "确认导入").click();
  await assertEvaluationView(page, raw.data.sample, expected);

  const dataset = await download(page, directory, `${version}-batch`, "导出评估输入", "botscope-evaluation.json");
  const report = await download(page, directory, `${version}-batch`, "导出报告", "botscope-report.json");
  assert.deepEqual(report.data.dataset, dataset.data);
  assert.deepEqual(dataset.data.samples[0], raw.data.sample);
  const outcomes = new Map(report.data.outcomes.map(({ sampleId, outcome }) => [sampleId, outcome]));
  assert.equal(outcomes.get(raw.data.sample.id), "truePositive");
  assert.deepEqual(["E2E-A-MISSING", "E2E-A-UNCERTAIN", "E2E-H-FIX", "E2E-H-SAME"].map((id) => outcomes.get(id)), expected.outcomes);

  await page.reload();
  await choose(page, button(page, "导入 JSON"), dataset.path);
  await page.getByText("本地 JSON", { exact: true }).waitFor();
  await assertEvaluationView(page, raw.data.sample, expected);
  const replay = await download(page, directory, `${version}-readback`, "导出报告", "botscope-report.json");
  assert.deepEqual(replay.data, report.data);
  return { dataset, report };
}

async function verifyComparison(page, directory, baseline, candidate, sample) {
  await page.getByRole("link", { name: "版本对比" }).click();
  await choose(page, button(page, "导入基线 JSON"), baseline.report.path);
  await choose(page, button(page, "导入候选 JSON"), candidate.dataset.path);
  await page.locator("#regression-results").waitFor();
  assert.equal(await page.locator('[data-consistency="sharedDecisionCoverage"]').textContent(), "60%3 / 5");
  assert.equal(await page.locator('[data-consistency="agreement"]').textContent(), "66.67%2 / 3");
  assert.deepEqual(await page.locator('#shared-metric-rows [data-metric="automatedDetection"] td').allTextContents(), ["100%1 / 1", "100%1 / 1", "0 百分点"]);
  assert.deepEqual(await page.locator('#shared-metric-rows [data-metric="falsePositive"] td').allTextContents(), ["50%1 / 2", "0%0 / 2", "-50 百分点"]);

  const exported = await download(page, directory, "comparison", "导出对比 JSON", "botscope-regression.json");
  const report = exported.data;
  assert.deepEqual(report.scope, { environmentId: null, sampleCount: 5 });
  assert.equal(report.direction, "candidate-minus-baseline");
  assert.deepEqual(report.versions.baseline.dataset, baseline.dataset.data);
  assert.deepEqual(report.versions.candidate.dataset, candidate.dataset.data);
  assert.deepEqual(report.versions.baseline.summary, baseline.report.data.summary);
  assert.deepEqual(report.versions.candidate.summary, candidate.report.data.summary);
  const expectedDeltas = { coverage: 0, automatedDetection: 50, falseNegative: -50, falsePositive: -50, latency: 15 };
  for (const [name, value] of Object.entries(expectedDeltas)) assert.equal(report.deltas[name].value, value);
  assert.deepEqual(report.decisionConsistency.sampleIds, [sample.id, "E2E-H-FIX", "E2E-H-SAME"]);
  const changes = new Map(report.transitions.rows.map((row) => [row.sampleId, row]));
  assert.deepEqual([
    changes.get(sample.id).transition, changes.get(sample.id).verdictChanged, changes.get(sample.id).actionChanged,
    changes.get("E2E-A-MISSING").transition, changes.get("E2E-A-UNCERTAIN").transition, changes.get("E2E-H-FIX").transition,
  ], ["unchanged", false, true, "newlyDecided", "lostDecision", "fixed"]);
  const replay = compareVersions(report.versions.baseline.dataset, report.versions.candidate.dataset, report.scope.environmentId);
  assert.deepEqual(replay.deltas, report.deltas);
  assert.deepEqual(replay.transitions, report.transitions);
  assert.deepEqual(replay.decisionConsistency, report.decisionConsistency);
}

async function run() {
  assert.ok(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && url.pathname === "/" && !url.search,
    "BOTSCOPE_URL 需要指向本地 HTTP 服务根路径");
  const directory = await mkdtemp(path.join(__dirname, ".offline-e2e-"));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
    const context = await browser.newContext({ serviceWorkers: "block" });
    const unexpectedRequests = [];
    await context.route("**/*", (route) => {
      const request = route.request();
      const target = new URL(request.url());
      if (target.protocol === "blob:" || target.protocol === "data:" ||
          (target.origin === url.origin && request.method() === "GET" && !target.search && paths.has(target.pathname))) {
        return route.continue();
      }
      unexpectedRequests.push(`${request.method()} ${target.origin}${target.pathname}`);
      return route.abort("blockedbyclient");
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.on("websocket", () => unexpectedRequests.push("WebSocket"));
    await page.goto(url.href);
    const raw = await capture(page, directory);
    const files = await fixtures(directory, raw.data.sample);
    await page.getByRole("link", { name: "离线评估" }).click();
    const baseline = await evaluateVersion(page, directory, raw, files.truth, files.baseline, "baseline");
    const candidate = await evaluateVersion(page, directory, raw, files.truth, files.candidate, "candidate");
    await verifyComparison(page, directory, baseline, candidate, raw.data.sample);
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(unexpectedRequests, []);
    console.log("离线 Chromium 端到端通过 · 实际文件交接、两版回读、共同判定 3/5、一致 2/3、导出复算及隐私边界");
  } finally {
    try {
      await browser?.close();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
