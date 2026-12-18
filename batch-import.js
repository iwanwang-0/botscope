"use strict";

function setupBatchImport(acceptEvaluation) {
  const byId = (id) => document.getElementById(`batch-${id}`);
  const dialog = byId("dialog");
  const previewResults = byId("preview-results");
  const errorMessage = byId("error");
  const slots = { samples: emptySelection(), detections: emptySelection() };
  let preview = null;
  let previewError = "";
  let usingExample = false;

  function emptySelection() {
    return { data: [], fileCount: 0, pending: false, error: "" };
  }

  function render() {
    const { samples, detections } = slots;
    const sampleStatus = samples.pending ? "正在读取样本…" : samples.fileCount > 0
      ? `已选择 ${samples.fileCount} 个文件 · ${samples.data.length} 条样本` : "尚未选择样本";
    const logStatus = detections.pending ? "正在读取日志…" : detections.fileCount > 0
      ? `已选择 1 个文件 · ${detections.data.length} 条记录` : "尚未选择检测日志";
    byId("samples-status").textContent = samples.error ? "样本文件需要修正" : (usingExample ? `模拟数据 · ${sampleStatus}` : sampleStatus);
    byId("detections-status").textContent = detections.error ? "检测日志需要修正" : logStatus;
    byId("clear-detections").disabled = detections.fileCount === 0;
    byId("preview").disabled = samples.data.length === 0 || samples.pending || detections.pending || Boolean(samples.error || detections.error);
    byId("confirm").disabled = !preview?.evaluation;
    previewResults.hidden = preview === null;
    if (preview) {
      for (const [count, value] of Object.entries(preview.counts)) byId(`count-${count}`).textContent = value;
    }
    const problems = [samples.error, detections.error, previewError].filter(Boolean);
    errorMessage.textContent = problems.join("。 ");
    errorMessage.hidden = problems.length === 0;
  }

  function invalidatePreview() {
    preview = null;
    previewError = "";
    render();
  }

  function reset() {
    slots.samples = emptySelection();
    slots.detections = emptySelection();
    usingExample = false;
    invalidatePreview();
  }

  async function selectFiles(kind, files) {
    if (files.length === 0) return;
    const selection = { ...emptySelection(), fileCount: files.length, pending: true };
    slots[kind] = selection;
    usingExample = false;
    invalidatePreview();
    const isSamples = kind === "samples";
    const parse = isSamples ? BatchMatching.readSamples : BatchMatching.readDetectionLog;
    const label = isSamples ? "样本文件" : "检测日志";
    for (const [index, file] of files.entries()) {
      let contents;
      try {
        contents = await file.text();
      } catch {
        selection.error = `${label} ${index + 1} 无法读取，请重新选择文件`;
        break;
      }
      if (slots[kind] !== selection || !dialog.open) return;
      try {
        for (const item of parse(contents)) selection.data.push(item);
      } catch (error) {
        selection.error = `${label} ${index + 1} · ${error.message}`;
        break;
      }
    }
    if (selection.error) selection.data = [];
    else if (isSamples && selection.data.length === 0) selection.error = "所选文件没有样本，请选择至少一条样本";
    selection.pending = false;
    if (slots[kind] === selection && dialog.open) render();
  }

  function loadExample() {
    const [first, ...remaining] = sampleData.samples;
    const interaction = {
      kind: "botscope-interaction-sample",
      schemaVersion: 1,
      sample: first,
      units: { time: "ms", position: "css-px" },
      durationMs: 150,
      counts: { move: 1, click: 0, wheel: 0, keyboard: 0 },
      events: [{ type: "mouseMove", atMs: 120, x: 5, y: 7, dx: null, dy: null }],
    };
    const samples = [interaction, { schemaVersion: 1, samples: remaining }]
      .flatMap((document) => BatchMatching.readSamples(JSON.stringify(document)));
    const detections = BatchMatching.readDetectionLog(JSON.stringify({ schemaVersion: 1, detections: [...sampleData.detections].reverse() }));
    slots.samples = { ...emptySelection(), data: samples, fileCount: 2 };
    slots.detections = { ...emptySelection(), data: detections, fileCount: 1 };
    usingExample = true;
    invalidatePreview();
  }

  function showPreview() {
    preview = null;
    previewError = "";
    try {
      preview = BatchMatching.preview(slots.samples.data, slots.detections.data);
      previewError = preview.error ?? "";
    } catch (error) {
      previewError = error.message;
    }
    render();
  }

  for (const kind of Object.keys(slots)) {
    const input = byId(`${kind}-input`);
    byId(`choose-${kind}`).addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      const files = Array.from(input.files);
      input.value = "";
      selectFiles(kind, files);
    });
  }
  byId("clear-detections").addEventListener("click", () => {
    slots.detections = emptySelection();
    invalidatePreview();
  });
  byId("load-example").addEventListener("click", loadExample);
  byId("preview").addEventListener("click", showPreview);
  byId("cancel").addEventListener("click", () => dialog.close());
  byId("confirm").addEventListener("click", () => {
    if (!preview?.evaluation) return;
    acceptEvaluation(preview.evaluation, usingExample ? "syntheticExample" : "localImport");
    dialog.close();
  });
  dialog.addEventListener("close", () => {
    if (!dialog.open) reset();
  });

  return () => {
    reset();
    dialog.showModal();
  };
}
