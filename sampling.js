"use strict";

(() => {
  const { Capture, categories } = InteractionSampling;
  const capture = new Capture();
  const byId = (id) => document.getElementById(id);
  const truth = byId("truth");
  const environment = byId("environment");
  const practiceArea = byId("practice-area");
  const practiceInput = byId("practice-input");
  const practiceTarget = byId("practice-target");
  const errorMessage = byId("sampling-error");
  const pageSize = 50;
  let eventPage = 0;
  let countFrame = null;
  let environmentObservation = null;
  let interactionSummary = null;
  let riskAssessment = null;

  const stateLabels = { idle: "未开始", recording: "采集中", stopped: "已停止" };
  const truthLabels = { human: "人工", automation: "自动化" };
  const typeLabels = { mouseMove: "鼠标移动", click: "鼠标点击", wheel: "滚轮", keyDown: "按下", keyUp: "释放", textInput: "输入变化" };
  const deltaLabels = { "css-px": "CSS 像素", line: "行", page: "页" };
  const analysisNumber = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
  const environmentLabels = {
    unchecked: "尚未检查环境声明",
    declared: "有自动化声明",
    notObserved: "未观察到自动化声明",
    unavailable: "自动化声明不可用",
  };
  const riskReasons = {
    noBehaviorSummary: "当前没有可评估的行为摘要。",
    poorDataQuality: "本轮包含异常或不可核实的统计，暂缓计算分值。",
    mixedTiming: "点击与输入的节奏表现不同，综合证据保留为不确定。",
    insufficientTiming: "有效间隔数量或时间分辨率不足。",
    environmentUnavailable: "当前缺少可读的环境声明结果。",
    declarationWithTiming: "浏览器提供了自动化声明，且本轮有可解释的交互间隔。",
    declarationWithConcentratedTiming: "浏览器提供了自动化声明，且本轮至少一个通道的间隔较集中。",
    timingOnly: "两个通道都观察到较集中的节奏，综合判定仍不确定。",
    insufficientSupport: "当前环境读数和行为统计提供的线索不足。",
  };
  const riskTimingLabels = {
    missing: "无间隔统计", invalid: "统计格式异常", short: "间隔数量不足", unresolved: "包含同时间戳间隔，分辨率不足",
    concentrated: "节奏较集中", variable: "节奏有波动",
  };
  const riskQualityLabels = {
    missing: "暂无行为摘要", invalid: "质量统计格式异常", degraded: "存在异常、缺项或溢出", usable: "质量计数符合规则",
  };

  function renderCounts() {
    for (const [category, count] of Object.entries(capture.counts)) {
      byId(`count-${category}`).textContent = count;
    }
  }

  function record(type, details) {
    if (capture.record(type, performance.now(), details) && countFrame === null) {
      countFrame = requestAnimationFrame(() => {
        countFrame = null;
        renderCounts();
      });
    }
  }

  function position(event) {
    const { left, right, top, bottom } = practiceArea.getBoundingClientRect();
    const { clientX, clientY } = event;
    if (!(clientX >= left && clientX < right && clientY >= top && clientY < bottom)) return null;
    return { x: clientX - left, y: clientY - top };
  }

  function resetPractice() {
    practiceInput.value = "";
    practiceTarget.setAttribute("aria-pressed", "false");
    byId("wheel-practice").scrollTop = 0;
  }

  function sampleId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return `INT-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  }

  function start() {
    errorMessage.hidden = true;
    if (!truth.value) {
      errorMessage.textContent = "请选择样本真值。";
      errorMessage.hidden = false;
      truth.focus();
      return;
    }
    try {
      capture.start({
        id: sampleId(), environmentId: environment.value, truth: truth.value, sampledAt: new Date().toISOString(),
      }, performance.now());
    } catch (error) {
      errorMessage.textContent = error.message.replace("samples[0].environmentId · ", "环境标识");
      errorMessage.hidden = false;
      environment.focus();
      return;
    }
    environmentObservation = null;
    interactionSummary = null;
    riskAssessment = null;
    eventPage = 0;
    resetPractice();
    renderState();
    byId("stop-sampling").focus();
  }

  function stop() {
    capture.stop(performance.now());
    interactionSummary = InteractionAnalysis.summarize(capture.events());
    riskAssessment = null;
    practiceInput.value = "";
    renderState();
  }

  function clear() {
    capture.clear();
    environmentObservation = null;
    interactionSummary = null;
    riskAssessment = null;
    eventPage = 0;
    errorMessage.hidden = true;
    resetPractice();
    renderState();
    byId("start-sampling").focus();
  }

  function checkEnvironment() {
    const webdriver = BrowserEnvironment.readWebdriver(navigator);
    environmentObservation = { webdriver, sampleId: capture.sample?.id ?? null };
    riskAssessment = null;
    renderEnvironment();
    renderRisk();
  }

  function environmentReport() {
    if (capture.status !== "stopped" || environmentObservation?.sampleId !== capture.sample.id) return null;
    const { sampleId, webdriver } = environmentObservation;
    return { schemaVersion: 1, kind: "botscope-environment-evidence", sampleId, webdriver };
  }

  function renderEnvironment() {
    const observation = environmentObservation;
    byId("environment-check-result").textContent = observation ? environmentLabels[observation.webdriver] : "尚未检查";
    let sampleNote = "无需标注即可检查。采集开始后检查可关联样本，停止后可下载证据。";
    if (observation) {
      sampleNote = observation.sampleId === null
        ? "未关联样本。开始采集后可重新检查并关联。"
        : `关联样本 ${observation.sampleId}`;
    }
    byId("environment-check-sample").textContent = sampleNote;
    byId("clear-environment-check").disabled = observation === null;
    byId("export-environment").disabled = environmentReport() === null;
  }

  function formatMeasure(value, unit) {
    return value === null ? "不可用" : `${analysisNumber.format(value)} ${unit}`;
  }

  function describeIntervals({ count, min, mean, max }) {
    if (count === 0) return "无有效间隔";
    return `${count} 个有效间隔 · 最短 ${formatMeasure(min, "ms")} · 平均 ${formatMeasure(mean, "ms")} · 最长 ${formatMeasure(max, "ms")}`;
  }

  function renderAnalysis() {
    const active = interactionSummary !== null;
    const rows = byId("analysis-rows");
    const segments = byId("analysis-segments");
    const segmentList = byId("analysis-segment-list");
    const qualityNote = byId("analysis-quality");
    byId("export-analysis").disabled = !active;
    byId("analysis-placeholder").hidden = active;
    byId("analysis-result").hidden = !active;
    rows.replaceChildren();
    segmentList.replaceChildren();
    segments.hidden = true;
    segments.open = false;
    qualityNote.textContent = "";
    if (!active) return;

    const { mouse, click, wheel, keyboard, quality } = interactionSummary;
    const wheelTotals = Object.entries(wheel.byUnit).filter(([, item]) => item.count > 0).map(([unit, item]) =>
      `${item.count} 次 · 水平 ${formatMeasure(item.deltaX, deltaLabels[unit])} / 垂直 ${formatMeasure(item.deltaY, deltaLabels[unit])}`);
    const readings = [
      ["鼠标移动", mouse.moveCount, `${mouse.segments.length} 段路径 · ${mouse.steps} 次有效位移 · 总长度 ${formatMeasure(mouse.length, "CSS 像素")}`],
      ["鼠标点击", click.count, describeIntervals(click.intervals)],
      ["滚轮", wheel.count, wheelTotals.join(" ｜ ") || "无有效滚轮数据"],
      ["键盘与输入", `按下 ${keyboard.keyDownCount} · 释放 ${keyboard.keyUpCount} · 输入变化 ${keyboard.inputCount}`, describeIntervals(keyboard.inputIntervals)],
    ];
    for (const [label, count, details] of readings) {
      const row = rows.insertRow();
      const heading = document.createElement("th");
      heading.scope = "row";
      heading.textContent = label;
      row.append(heading);
      row.insertCell().textContent = count;
      row.insertCell().textContent = details;
    }
    const items = document.createDocumentFragment();
    for (const { points, steps, length } of mouse.segments) {
      const item = document.createElement("li");
      item.textContent = `${points} 个位置 · ${steps} 次有效位移 · ${formatMeasure(length, "CSS 像素")}`;
      items.append(item);
    }
    segmentList.append(items);
    segments.hidden = mouse.segments.length === 0;
    const overflow = quality.overflow ? " · 部分累计量超出数值范围" : "";
    qualityNote.textContent = `数据质量 · 排除 ${quality.discardedEvents} 条异常事件 · ${quality.unusableMoveSteps} 次位移不可用 · ${quality.unusableInputIntervals} 个输入间隔不可用${overflow}`;
  }

  function assessCurrentRisk() {
    if (capture.status !== "stopped") return;
    const webdriver = environmentObservation?.sampleId === capture.sample.id ? environmentObservation.webdriver : "unchecked";
    riskAssessment = LocalRiskAssessment.assessRisk({
      webdriver,
      clickIntervals: interactionSummary?.click.intervals,
      inputIntervals: interactionSummary?.keyboard.inputIntervals,
      quality: interactionSummary?.quality,
    });
    renderRisk();
  }

  function describeRiskTiming({ status, count }) {
    return `${count === null ? "" : `${count} 个间隔 · `}${riskTimingLabels[status]}`;
  }

  function renderRisk() {
    const stopped = capture.status === "stopped";
    const result = riskAssessment;
    const evidenceList = byId("risk-evidence");
    const placeholder = byId("risk-placeholder");
    byId("assess-risk").disabled = !stopped;
    byId("risk-result").hidden = result === null;
    placeholder.hidden = result !== null;
    placeholder.textContent = stopped ? "点击执行，使用当前环境结果和本轮行为摘要。" : "停止采集后可执行风险评估。";
    evidenceList.replaceChildren();
    if (result === null) {
      for (const id of ["risk-verdict", "risk-score", "risk-reason"]) byId(id).textContent = "";
      return;
    }

    byId("risk-verdict").textContent = result.verdict === "riskIndicated" ? "有自动化风险迹象" : "不确定";
    byId("risk-score").textContent = result.score === null ? "分值不可用" : `分值 ${result.score} / 100`;
    byId("risk-reason").textContent = riskReasons[result.reason];
    const { environment: declaration, click, input, quality } = result.evidence;
    for (const [name, detail] of [
      ["浏览器声明", environmentLabels[declaration]], ["点击间隔", describeRiskTiming(click)],
      ["输入间隔", describeRiskTiming(input)], ["数据质量", riskQualityLabels[quality.status]], ["规则版本", result.version],
    ]) {
      const item = document.createElement("div");
      const term = document.createElement("dt");
      const description = document.createElement("dd");
      term.textContent = name;
      description.textContent = detail;
      item.append(term, description);
      evidenceList.append(item);
    }
  }

  function renderState() {
    const { status, sample, durationMs, eventCount } = capture;
    const recording = status === "recording";
    const stopped = status === "stopped";
    byId("capture-state").textContent = stateLabels[status];
    byId("capture-state").dataset.status = status;
    byId("capture-meta").hidden = sample === null;
    byId("capture-id").textContent = sample?.id ?? "";
    byId("capture-label").textContent = sample ? `${truthLabels[sample.truth]} · ${sample.environmentId}` : "";
    practiceArea.dataset.status = status;
    truth.disabled = environment.disabled = recording;
    byId("start-sampling").disabled = recording;
    byId("start-sampling").textContent = stopped ? "开始新一轮" : "开始采集";
    byId("stop-sampling").disabled = !recording;
    byId("clear-sampling").disabled = sample === null;
    byId("export-interaction").disabled = byId("export-evaluation").disabled = !stopped;
    renderEnvironment();
    renderAnalysis();
    renderRisk();

    const notes = {
      idle: "停止采集后可查看时间轴并导出。",
      recording: "事件计数实时更新，停止后查看时间轴。",
      stopped: `共 ${eventCount} 条事件，用时 ${durationMs} ms。开始新一轮会替换此样本。`,
    };
    byId("timeline-note").textContent = notes[status];
    byId("timeline-chart").hidden = byId("timeline-details").hidden = !stopped || eventCount === 0;
    renderCounts();
    drawChart();
    renderEventPage();
  }

  function drawChart() {
    const bins = { move: new Set(), click: new Set(), wheel: new Set(), keyboard: new Set() };
    const duration = capture.durationMs ?? 0;
    const span = Math.max(duration, 1);
    for (const { type, atMs } of capture.events()) {
      bins[categories[type]].add(Math.round(atMs / span * 90));
    }
    byId("timeline-end").textContent = `${duration} ms`;
    for (const [category, occupied] of Object.entries(bins)) {
      const marks = Array.from(occupied, (bin) => {
        const mark = document.createElement("i");
        mark.style.left = `${bin / 90 * 100}%`;
        return mark;
      });
      byId(`track-${category}`).replaceChildren(...marks);
    }
  }

  function eventDetails(event) {
    switch (event.type) {
      case "mouseMove": {
        const offset = event.dx === null ? "" : ` · 位移 (${event.dx}, ${event.dy})`;
        return `位置 (${event.x}, ${event.y})${offset} CSS 像素`;
      }
      case "click": return `位置 (${event.x}, ${event.y}) CSS 像素`;
      case "wheel": return `位置 (${event.x}, ${event.y}) CSS 像素 · 滚动量 (${event.deltaX}, ${event.deltaY}) ${deltaLabels[event.deltaUnit]}`;
      case "textInput": return event.intervalMs === null ? "本轮首次输入变化" : `距上次输入变化 ${event.intervalMs} ms`;
      default: return "仅记录相对时间";
    }
  }

  function renderEventPage() {
    const offset = eventPage * pageSize;
    const total = capture.status === "stopped" ? capture.eventCount : 0;
    const events = total > 0 ? capture.events(offset, pageSize) : [];
    const rows = events.map((event) => {
      const row = document.createElement("tr");
      for (const value of [`${event.atMs} ms`, typeLabels[event.type], eventDetails(event)]) {
        row.insertCell().textContent = value;
      }
      return row;
    });
    byId("event-rows").replaceChildren(...rows);
    byId("event-pagination").hidden = total <= pageSize;
    byId("event-page").textContent = total > 0 ? `${offset + 1}–${offset + events.length} / ${total} 条` : "";
    byId("event-prev").disabled = eventPage === 0;
    byId("event-next").disabled = offset + events.length >= total;
  }

  function download(report, suffix) {
    if (report === null) return;
    const blob = new Blob([`${JSON.stringify(report, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${capture.sample.id}-${suffix}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  practiceArea.addEventListener("pointermove", (event) => {
    if (capture.status !== "recording" || event.pointerType !== "mouse") return;
    const point = position(event);
    if (point) record("mouseMove", point);
    else capture.resetPointer();
  });
  practiceArea.addEventListener("pointerleave", () => capture.resetPointer());
  practiceArea.addEventListener("click", (event) => {
    if (capture.status !== "recording" || event.detail === 0 || (event.pointerType && event.pointerType !== "mouse")) return;
    const point = position(event);
    if (point) record("click", point);
  });
  practiceArea.addEventListener("wheel", (event) => {
    if (capture.status !== "recording") return;
    const point = position(event);
    const deltaUnit = ["css-px", "line", "page"][event.deltaMode];
    if (point && deltaUnit) record("wheel", { x: point.x, y: point.y, deltaUnit, deltaX: event.deltaX, deltaY: event.deltaY });
  }, { passive: true });

  practiceTarget.addEventListener("click", () => {
    const pressed = practiceTarget.getAttribute("aria-pressed") === "true";
    practiceTarget.setAttribute("aria-pressed", String(!pressed));
  });
  for (const [name, type] of [["keydown", "keyDown"], ["keyup", "keyUp"], ["input", "textInput"]]) {
    practiceInput.addEventListener(name, () => {
      if (document.activeElement === practiceInput) record(type);
    });
  }
  practiceInput.addEventListener("paste", (event) => event.preventDefault());
  practiceInput.addEventListener("drop", (event) => event.preventDefault());

  byId("start-sampling").addEventListener("click", start);
  byId("stop-sampling").addEventListener("click", () => {
    stop();
    byId("export-interaction").focus();
  });
  byId("clear-sampling").addEventListener("click", clear);
  byId("check-environment").addEventListener("click", checkEnvironment);
  byId("clear-environment-check").addEventListener("click", () => {
    environmentObservation = null;
    riskAssessment = null;
    renderEnvironment();
    renderRisk();
  });
  byId("assess-risk").addEventListener("click", assessCurrentRisk);
  byId("export-environment").addEventListener("click", () => download(environmentReport(), "environment"));
  byId("export-analysis").addEventListener("click", () => {
    if (interactionSummary === null) return;
    download({ schemaVersion: 1, kind: "botscope-interaction-analysis", sampleId: capture.sample.id, summary: interactionSummary }, "analysis");
  });
  byId("export-interaction").addEventListener("click", () => download(capture.interactionReport(), "interaction"));
  byId("export-evaluation").addEventListener("click", () => download(capture.evaluationInput(), "evaluation"));
  byId("event-prev").addEventListener("click", () => { eventPage -= 1; renderEventPage(); });
  byId("event-next").addEventListener("click", () => { eventPage += 1; renderEventPage(); });
  window.addEventListener("blur", () => capture.resetPointer());
  window.addEventListener("pagehide", () => {
    if (capture.status === "recording") stop();
    else practiceInput.value = "";
  });
  resetPractice();
  renderState();
})();
