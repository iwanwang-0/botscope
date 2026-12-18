"use strict";

(() => {
  const labels = {
    truth: { automation: "自动化", human: "人工", uncertain: "不确定" },
    action: { allow: "放行", challenge: "挑战", block: "拦截" },
    outcome: {
      truePositive: "正确检出",
      trueNegative: "正确判为人工",
      falsePositive: "误报",
      falseNegative: "漏报",
      uncertain: "判定不确定",
      missingVerdict: "缺失判定",
      noRecord: "无检测记录",
    },
  };
  const unknownOutcomes = ["uncertain", "missingVerdict", "noRecord"];
  const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
  const decimal = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
  const byId = (id) => document.getElementById(id);
  const filters = document.querySelectorAll("[data-filter]");
  const fileInput = byId("dataset-file");
  const errorMessage = byId("import-error");
  let activeEvaluation;
  let activeSource;
  let activeFilter = "all";
  let loadRevision = 0;

  function element(tag, text = "", className = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function renderMetrics({ coverage, automatedDetection, falseNegative, falsePositive, latency }) {
    for (const [name, metric] of Object.entries({ coverage, automatedDetection, falseNegative, falsePositive })) {
      const card = byId(name);
      card.querySelector(".metric-value").textContent = metric.value === null ? "不可用" : percent.format(metric.value);
      card.querySelector(".metric-count").textContent = `${metric.numerator} / ${metric.denominator}`;
    }
    const latencyCard = byId("latency");
    latencyCard.querySelector(".metric-value").textContent = latency.meanMs === null ? "不可用" : `${decimal.format(latency.meanMs)} ms`;
    latencyCard.querySelector(".metric-count").textContent = `${latency.count} / ${latency.eligibleCount}`;
  }

  function renderOverview({ confusionMatrix, totalSamples, metrics: { coverage } }) {
    const rows = Object.entries(confusionMatrix).map(([truth, predictions]) => {
      const row = element("tr");
      const heading = element("th", labels.truth[truth]);
      heading.scope = "row";
      row.append(heading);
      for (const prediction of ["automation", "human"]) {
        row.append(element("td", predictions[prediction], prediction === truth ? "correct-cell" : "incorrect-cell"));
      }
      for (const outcome of unknownOutcomes) row.append(element("td", predictions[outcome]));
      return row;
    });
    byId("matrix-rows").replaceChildren(...rows);

    byId("completeness-summary").textContent = `共 ${totalSamples} 条样本，${totalSamples - coverage.numerator} 条未判定。`;
    byId("count-decided").textContent = coverage.numerator;
    byId("coverage-fill").style.width = `${(coverage.value ?? 0) * 100}%`;
    for (const outcome of unknownOutcomes) {
      byId(`count-${outcome}`).textContent = confusionMatrix.automation[outcome] + confusionMatrix.human[outcome];
    }
  }

  function timeCell(timestamp) {
    const cell = element("td", timestamp === null ? "—" : "");
    if (timestamp !== null) {
      const time = element("time", "", "time");
      time.dateTime = timestamp;
      time.append(element("span", timestamp.slice(0, 10), "time-date"), timestamp.slice(11, -1));
      cell.append(time);
    }
    return cell;
  }

  function detailRow(sample, detection, result, group) {
    const row = element("tr");
    const sampleCell = element("th");
    sampleCell.scope = "row";
    sampleCell.append(element("span", sample.id, "sample-id"), element("span", sample.environmentId, "environment"));
    const resultCell = element("td");
    resultCell.append(element("span", labels.outcome[result.outcome], `result ${group}`));
    row.append(
      sampleCell,
      element("td", labels.truth[sample.truth]),
      element("td", labels.truth[detection?.verdict] ?? "—"),
      resultCell,
      element("td", labels.action[detection?.action] ?? "—"),
      timeCell(sample.sampledAt),
      timeCell(detection?.decidedAt ?? null),
      element("td", result.latencyMs === null ? "—" : `${decimal.format(result.latencyMs)} ms`, "numeric"),
    );
    return row;
  }

  function outcomeGroup(outcome) {
    if (outcome === "truePositive" || outcome === "trueNegative") return "correct";
    if (unknownOutcomes.includes(outcome)) return "undecided";
    return "incorrect";
  }

  function renderDetails() {
    const { dataset, outcomes } = activeEvaluation;
    const detections = new Map(dataset.detections.map((record) => [record.sampleId, record]));
    const counts = { all: outcomes.length, correct: 0, incorrect: 0, undecided: 0 };
    const rows = document.createDocumentFragment();
    for (const [index, result] of outcomes.entries()) {
      const group = outcomeGroup(result.outcome);
      counts[group] += 1;
      if (activeFilter === "all" || activeFilter === group) {
        rows.append(detailRow(dataset.samples[index], detections.get(result.sampleId), result, group));
      }
    }
    if (!rows.hasChildNodes()) {
      const emptyRow = element("tr");
      const empty = element("td", "当前筛选没有样本。", "empty");
      empty.colSpan = 8;
      emptyRow.append(empty);
      rows.append(emptyRow);
    }
    byId("sample-rows").replaceChildren(rows);
    for (const button of filters) {
      const { filter } = button.dataset;
      button.setAttribute("aria-pressed", String(filter === activeFilter));
      button.querySelector("span").textContent = counts[filter];
    }
  }

  function showEvaluation(evaluation, source) {
    activeEvaluation = evaluation;
    activeSource = source;
    activeFilter = "all";
    const isSample = source === "syntheticExample";
    const sourceLabel = byId("source-label");
    sourceLabel.textContent = isSample ? "模拟数据" : "本地 JSON";
    sourceLabel.dataset.source = source;
    const { dataset, summary } = evaluation;
    const environments = new Set(dataset.samples.map((sample) => sample.environmentId)).size;
    byId("dataset-meta").textContent = `${summary.totalSamples} 条样本 · ${environments} 个环境`;
    byId("data-note").textContent = isSample ? "仅用于验证计算流程" : "数据仅在当前页面中处理";
    renderMetrics(summary.metrics);
    renderOverview(summary);
    renderDetails();
  }

  function loadSample() {
    loadRevision += 1;
    errorMessage.hidden = true;
    showEvaluation(BotScope.evaluateDataset(sampleData), "syntheticExample");
  }

  async function importFile(file) {
    const revision = ++loadRevision;
    errorMessage.hidden = true;
    let contents;
    try {
      contents = await file.text();
    } catch {
      if (revision === loadRevision) showImportError("无法读取所选文件");
      return;
    }
    if (revision !== loadRevision) return;
    let evaluation;
    try {
      evaluation = BotScope.evaluateJson(contents);
    } catch (error) {
      showImportError(error.message);
      return;
    }
    showEvaluation(evaluation, "localImport");
  }

  function showImportError(message) {
    errorMessage.textContent = `导入失败。${message}。当前数据仍可查看。`;
    errorMessage.hidden = false;
  }

  function downloadJson(filename, data) {
    const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = element("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  byId("load-sample").addEventListener("click", loadSample);
  byId("import-file").addEventListener("click", () => fileInput.click());
  byId("export-report").addEventListener("click", () => {
    downloadJson("botscope-report.json", { reportVersion: 1, source: activeSource, ...activeEvaluation });
  });
  byId("export-dataset").addEventListener("click", () => downloadJson("botscope-evaluation.json", activeEvaluation.dataset));
  const openBatch = setupBatchImport((evaluation, source) => {
    errorMessage.hidden = true;
    showEvaluation(evaluation, source);
  });
  byId("open-batch").addEventListener("click", () => {
    loadRevision += 1;
    openBatch();
  });
  fileInput.addEventListener("change", () => {
    const [file] = fileInput.files;
    fileInput.value = "";
    if (file) importFile(file);
  });
  for (const button of filters) {
    button.addEventListener("click", () => {
      activeFilter = button.dataset.filter;
      renderDetails();
    });
  }
  loadSample();
})();
