"use strict";

const InteractionAnalysis = (() => {
  const types = new Set(["mouseMove", "click", "wheel", "keyDown", "keyUp", "textInput"]);
  // Descriptive buckets for local-risk-v2. No key identity or per-press timing is exported.
  const largeStepPx = 100;
  const briefHoldMs = 10;
  const wheelUnits = ["css-px", "line", "page"];

  function emptyStatistics() {
    return { count: 0, min: null, mean: null, max: null };
  }

  function measure(statistics, value) {
    statistics.count += 1;
    statistics.min = Math.min(statistics.min ?? value, value);
    statistics.max = Math.max(statistics.max ?? value, value);
    const previousMean = statistics.mean ?? 0;
    statistics.mean = previousMean + (value - previousMean) / statistics.count;
  }

  function addFinite(total, value) {
    if (total === null) return null;
    const sum = total + value;
    return Number.isFinite(sum) ? sum : null;
  }

  function hasCoordinate(value) {
    return Number.isFinite(value) && value >= 0;
  }

  function moveLength(previous, { x, y, dx, dy }) {
    if (!previous || !Number.isFinite(dx) || !Number.isFinite(dy)) return null;
    const horizontal = x - previous.x;
    const vertical = y - previous.y;
    // Positions and offsets in capture exports are rounded to hundredths of a CSS pixel.
    if (Math.abs(horizontal - dx) >= 0.005 || Math.abs(vertical - dy) >= 0.005) return null;
    const distance = Math.hypot(horizontal, vertical);
    return Number.isFinite(distance) ? distance : null;
  }

  function summarize(events) {
    if (!Array.isArray(events)) throw new TypeError("需要交互事件数组");
    const mouse = { moveCount: 0, steps: 0, length: 0, segments: [] };
    const click = { count: 0, intervals: emptyStatistics() };
    const wheel = { count: 0, byUnit: Object.fromEntries(wheelUnits.map((unit) => [unit, { count: 0, deltaX: 0, deltaY: 0 }])) };
    const keyboard = { keyDownCount: 0, keyUpCount: 0, inputCount: 0, inputIntervals: emptyStatistics() };
    const quality = { discardedEvents: 0, unusableMoveSteps: 0, unusableInputIntervals: 0, overflow: false };
    const behavior = { moves: 0, jumps: 0, presses: 0, briefPresses: 0, wheelUp: 0, wheelDown: 0 };
    let pressStart = null;
    let inputChanges = 0;
    let keyActive = false;
    let previousMove = null;
    let previousClick = null;
    let previousInput = null;
    let previousTime = 0;

    for (const event of events) {
      const { type, atMs } = event ?? {};
      const known = types.has(type);
      if (!known || !Number.isFinite(atMs) || atMs < previousTime) {
        quality.discardedEvents += 1;
        pressStart = null;
        if (!known || type === "mouseMove") previousMove = null;
        if (!known || type === "click") previousClick = null;
        if (!known || type === "textInput") previousInput = null;
        continue;
      }
      previousTime = atMs;

      switch (type) {
        case "mouseMove": {
          const { x, y, dx, dy } = event;
          if (!hasCoordinate(x) || !hasCoordinate(y)) {
            quality.discardedEvents += 1;
            previousMove = null;
            break;
          }
          mouse.moveCount += 1;
          const startOfSegment = dx === null && dy === null;
          const distance = startOfSegment ? null : moveLength(previousMove, event);
          if (distance === null) {
            if (!startOfSegment) quality.unusableMoveSteps += 1;
            mouse.segments.push({ points: 1, steps: 0, length: 0 });
          } else {
            const segment = mouse.segments.at(-1);
            segment.points += 1;
            segment.steps += 1;
            segment.length = addFinite(segment.length, distance);
            if (distance > 0) behavior.moves += 1;
            if (distance >= largeStepPx) behavior.jumps += 1;
            mouse.steps += 1;
            mouse.length = addFinite(mouse.length, distance);
          }
          previousMove = { x, y };
          break;
        }
        case "click":
          click.count += 1;
          if (previousClick !== null) measure(click.intervals, atMs - previousClick);
          previousClick = atMs;
          break;
        case "wheel": {
          const { deltaX, deltaY, deltaUnit } = event;
          if (!wheelUnits.includes(deltaUnit) || !Number.isFinite(deltaX) || !Number.isFinite(deltaY)) {
            quality.discardedEvents += 1;
            break;
          }
          wheel.count += 1;
          if (deltaY < 0) behavior.wheelUp += 1;
          if (deltaY > 0) behavior.wheelDown += 1;
          const unit = wheel.byUnit[deltaUnit];
          unit.count += 1;
          unit.deltaX = addFinite(unit.deltaX, deltaX);
          unit.deltaY = addFinite(unit.deltaY, deltaY);
          break;
        }
        case "keyDown":
          // Only pair an unambiguous down → one input → up. Ignore overlaps and repeats.
          pressStart = keyActive ? null : atMs;
          keyActive = true;
          inputChanges = 0;
          keyboard.keyDownCount += 1;
          break;
        case "keyUp":
          if (pressStart !== null && inputChanges === 1) {
            behavior.presses += 1;
            if (atMs - pressStart <= briefHoldMs) behavior.briefPresses += 1;
          }
          keyActive = false;
          pressStart = null;
          keyboard.keyUpCount += 1;
          break;
        case "textInput": {
          inputChanges += 1;
          keyboard.inputCount += 1;
          const { intervalMs } = event;
          if (previousInput !== null && intervalMs === atMs - previousInput) {
            measure(keyboard.inputIntervals, intervalMs);
          } else if (previousInput !== null || intervalMs != null) {
            quality.unusableInputIntervals += 1;
          }
          previousInput = atMs;
          break;
        }
      }
    }

    quality.overflow = mouse.length === null || Object.values(wheel.byUnit).some(({ deltaX, deltaY }) => deltaX === null || deltaY === null);
    if (mouse.steps === 0) mouse.length = null;
    for (const segment of mouse.segments) if (segment.steps === 0) segment.length = null;
    for (const unit of Object.values(wheel.byUnit)) {
      if (unit.count === 0) unit.deltaX = unit.deltaY = null;
    }
    return { units: { distance: "css-px", interval: "ms" }, mouse, click, wheel, keyboard, quality, behavior };
  }

  return { summarize };
})();

if (typeof module !== "undefined" && module.exports) module.exports = InteractionAnalysis;
