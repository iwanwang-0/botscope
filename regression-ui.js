"use strict";

(() => {
  const { compareVersions, makeReport, readVersion } = OfflineRegression;
  const byId = (id) => document.getElementById(id);
  const scope = byId("regression-environment");
  const filter = byId("regression-filter");
  const errorMessage = byId("regression-error");
  const slots = {
    baseline: { label: "基线版", status: "尚未导入" },
    candidate: { label: "候选版", status: "尚未导入" },
  };
  let comparison = null;

  const percentages = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 2 });
  const numbers = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
  const signed = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2, signDisplay: "exceptZero" });
  const names = {
    metric: {
      coverage: "检测覆盖率",
      automatedDetection: "自动化检出率",
      falseNegative: "漏报率",
      falsePositive: "人工误报率",
      latency: "平均检测延迟",
    },
    decision: { automation: "自动化", human: "人工", uncertain: "判定不确定", missingVerdict: "缺失判定", noRecord: "无检测记录" },
    outcome: { truePositive: "正确检出", trueNegative: "正确判为人工", falsePositive: "误报", falseNegative: "漏报" },
    action: { allow: "放行", challenge: "挑战", block: "拦截" },
    transition: {
      fixed: "修复", regressed: "退化", unchanged: "明确判定未变",
      newlyDecided: "新增明确判定", lostDecision: "失去明确判定", bothUndecided: "双方均未判定",
    },
  };

  function element(tag, text = "", className = "") {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function headerCell(text) {
    const node = element("th", text);
    node.scope = "row";
    return node;
  }

  function metricReading(tag, metric, isLatency = false) {
    let reading;
    let denominator;
    if (isLatency) {
      reading = metric.meanMs === null ? "不可用" : `${numbers.format(metric.meanMs)} ms`;
      denominator = `${metric.count} / ${metric.eligibleCount} 条可计算`;
    } else {
      reading = metric.value === null ? "不可用" : percentages.format(metric.value);
      denominator = `${metric.numerator} / ${metric.denominator}`;
    }
    const node = element(tag);
    node.append(element("span", reading, "metric-reading"), element("small", denominator));
    return node;
  }

  function renderMetricRows(target, baseline, candidate, deltas) {
    const rows = Object.keys(baseline).map((name) => {
      const row = element("tr");
      row.dataset.metric = name;
      const delta = deltas[name];
      const isLatency = name === "latency";
      const unit = isLatency ? "ms" : "百分点";
      row.append(
        headerCell(names.metric[name]),
        metricReading("td", baseline[name], isLatency),
        metricReading("td", candidate[name], isLatency),
        element("td", delta.value === null ? "不可用" : `${signed.format(delta.value)} ${unit}`),
      );
      return row;
    });
    byId(target).replaceChildren(...rows);
  }

  function renderMetrics() {
    const { baseline, candidate, deltas } = comparison;
    renderMetricRows("regression-metric-rows", baseline.summary.metrics, candidate.summary.metrics, deltas);
    const { environmentId, sampleCount } = comparison.scope;
    byId("comparison-scope").textContent = `${environmentId ?? "全部环境"} · ${sampleCount} 条样本 · 延迟有效数 / 明确判定数`;
  }

  function renderConsistency() {
    const result = comparison.decisionConsistency;
    const labels = { sharedDecisionCoverage: "双方均有明确判定", agreement: "明确判定一致率" };
    const summary = Object.entries(labels).map(([name, label]) => {
      const item = element("div");
      const value = metricReading("dd", result[name]);
      value.dataset.consistency = name;
      item.append(element("dt", label), value);
      return item;
    });
    byId("consistency-summary").replaceChildren(...summary);
    renderMetricRows("shared-metric-rows", result.baseline, result.candidate, result.deltas);
  }

  function decisionCell(result) {
    const node = element("td", names.decision[result.verdict]);
    const details = [];
    if (names.outcome[result.outcome]) details.push(names.outcome[result.outcome]);
    if (result.latencyMs !== null) details.push(`${numbers.format(result.latencyMs)} ms`);
    if (details.length) node.append(element("span", details.join(" · "), "decision-context"));
    return node;
  }

  function detailRow(row) {
    const line = element("tr");
    line.dataset.sampleId = row.sampleId;
    const sample = headerCell("");
    sample.append(element("span", row.sampleId, "sample-id"), element("span", row.environmentId, "environment"));
    const transition = element("td");
    const tone = row.transition === "fixed" ? "correct" : row.transition === "regressed" ? "incorrect" : "";
    transition.append(element("span", names.transition[row.transition], `result ${tone}`));
    line.append(
      sample, element("td", names.decision[row.truth]), decisionCell(row.baseline), decisionCell(row.candidate), transition,
      element("td", names.action[row.baseline.action] ?? "—"), element("td", names.action[row.candidate.action] ?? "—"),
      element("td", row.actionChanged ? "有变化" : "未变化", row.actionChanged ? "action-difference" : ""),
    );
    return line;
  }

  function renderDetails() {
    const all = comparison.transitions.rows;
    const selected = filter.value;
    const shared = selected === "sharedDecision" ? new Set(comparison.decisionConsistency.sampleIds) : null;
    const rows = document.createDocumentFragment();
    let visible = 0;
    for (const row of all) {
      const changed = row.verdictChanged || row.actionChanged || row.latencyChanged;
      if (selected === "all" || selected === row.transition || shared?.has(row.sampleId) || (selected === "changed" && changed) ||
          (selected === "actionChanged" && row.actionChanged)) {
        rows.append(detailRow(row));
        visible += 1;
      }
    }
    if (visible === 0) {
      const line = element("tr");
      const cell = element("td", "当前筛选没有样本。", "empty");
      cell.colSpan = 8;
      line.append(cell);
      rows.append(line);
    }
    byId("transition-rows").replaceChildren(rows);
    byId("visible-samples").textContent = `显示 ${visible} / ${all.length} 条样本`;
  }

  function refresh(resetScope = true) {
    const problems = [];
    for (const [side, slot] of Object.entries(slots)) {
      byId(`${side}-status`).textContent = slot.status;
      if (slot.error) problems.push(slot.error);
    }
    comparison = null;
    if (slots.baseline.dataset && slots.candidate.dataset) {
      const environment = resetScope ? null : scope.value || null;
      try {
        comparison = compareVersions(slots.baseline.dataset, slots.candidate.dataset, environment);
      } catch (error) {
        problems.push(error.message);
      }
    }
    errorMessage.textContent = problems.join("。 ");
    errorMessage.hidden = problems.length === 0;
    byId("regression-results").hidden = comparison === null;
    byId("regression-empty").hidden = comparison !== null || problems.length > 0;
    byId("export-regression").disabled = comparison === null;
    if (comparison === null) {
      for (const id of ["regression-metric-rows", "consistency-summary", "shared-metric-rows", "transition-counts", "transition-rows"]) {
        byId(id).replaceChildren();
      }
      return;
    }

    if (resetScope) {
      scope.replaceChildren(new Option("全部环境", ""), ...comparison.environments.map((id) => new Option(id, id)));
      filter.value = "all";
    }
    renderMetrics();
    renderConsistency();
    byId("transition-counts").replaceChildren(...Object.entries(comparison.transitions.counts).map(([kind, count]) => {
      const box = element("div");
      const total = element("dd", count);
      total.dataset.transition = kind;
      box.append(element("dt", names.transition[kind]), total);
      return box;
    }));
    renderDetails();
  }

  async function importVersion(side, file) {
    const label = side === "baseline" ? "基线版" : "候选版";
    const selection = { label, status: "正在读取…" };
    slots[side] = selection;
    refresh();
    let contents;
    try {
      contents = await file.text();
    } catch {
      selection.error = `${label}文件无法读取，请重新选择`;
    }
    if (slots[side] !== selection) return;
    if (!selection.error) {
      try {
        selection.dataset = readVersion(contents);
        selection.status = `本地 JSON · ${selection.dataset.samples.length} 条样本`;
      } catch (error) {
        selection.error = `${label} · ${error.message}`;
      }
    }
    if (selection.error) selection.status = "文件需要修正";
    refresh();
  }

  for (const side of Object.keys(slots)) {
    const input = byId(`${side}-file`);
    byId(`choose-${side}`).addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      const [file] = input.files;
      input.value = "";
      if (file) importVersion(side, file);
    });
  }
  scope.addEventListener("change", () => refresh(false));
  filter.addEventListener("change", () => { if (comparison) renderDetails(); });
  byId("load-regression-example").addEventListener("click", () => {
    for (const [side, dataset] of Object.entries(regressionExample)) {
      slots[side] = {
        dataset, label: side === "baseline" ? "模拟基线版" : "模拟候选版",
        status: `模拟数据 · ${dataset.samples.length} 条样本`,
      };
      byId(`${side}-label`).value = "";
    }
    refresh();
  });
  byId("export-regression").addEventListener("click", () => {
    if (!comparison) return;
    const baselineLabel = byId("baseline-label").value.trim() || slots.baseline.label;
    const candidateLabel = byId("candidate-label").value.trim() || slots.candidate.label;
    downloadJson("botscope-regression.json", makeReport(comparison, baselineLabel, candidateLabel));
  });
})();
