"use strict";

const InteractionSampling = (() => {
  const { validateDataset, validateSampleIdentity } = typeof module === "undefined" ? BotScope : require("./evaluation.js");
  const categories = Object.freeze({
    mouseMove: "move",
    click: "click",
    wheel: "wheel",
    keyDown: "keyboard",
    keyUp: "keyboard",
    textInput: "keyboard",
  });

  function emptyCounts() {
    return { move: 0, click: 0, wheel: 0, keyboard: 0 };
  }

  function roundPixel(value) {
    return Math.round(value * 100) / 100;
  }

  class Capture {
    #round = null;

    get status() {
      if (this.#round === null) return "idle";
      return this.#round.durationMs === null ? "recording" : "stopped";
    }

    get sample() { return this.#round?.sample ?? null; }
    get durationMs() { return this.#round?.durationMs ?? null; }
    get eventCount() { return this.#round?.events.length ?? 0; }
    get counts() { return { ...(this.#round?.counts ?? emptyCounts()) }; }

    start(metadata, now, { unlabeled = false } = {}) {
      if (this.status === "recording") throw new Error("请先结束当前采集");
      const sample = unlabeled ? validateSampleIdentity(metadata, "samples[0]") : validateDataset({ schemaVersion: 1, samples: [metadata] }).samples[0];
      this.#round = {
        sample: Object.freeze(sample),
        start: now,
        durationMs: null,
        events: [],
        counts: emptyCounts(),
        lastMove: null,
        lastInputMs: null,
      };
    }

    #elapsed(now) {
      const { start, events } = this.#round;
      return Math.max(events.at(-1)?.atMs ?? 0, Math.round(now - start));
    }

    resetPointer() {
      if (this.status === "recording") this.#round.lastMove = null;
    }

    record(type, now, details) {
      if (this.status !== "recording" || !Object.hasOwn(categories, type)) return false;
      const round = this.#round;
      const category = categories[type];
      const atMs = this.#elapsed(now);
      const event = { type, atMs };

      if (category !== "keyboard") {
        event.x = roundPixel(details.x);
        event.y = roundPixel(details.y);
      }
      if (type === "mouseMove") {
        event.dx = round.lastMove === null ? null : roundPixel(event.x - round.lastMove.x);
        event.dy = round.lastMove === null ? null : roundPixel(event.y - round.lastMove.y);
        round.lastMove = event;
      } else if (type === "wheel") {
        event.deltaX = details.deltaX;
        event.deltaY = details.deltaY;
        event.deltaUnit = details.deltaUnit;
      } else if (type === "textInput") {
        event.intervalMs = round.lastInputMs === null ? null : atMs - round.lastInputMs;
        round.lastInputMs = atMs;
      }

      round.events.push(Object.freeze(event));
      round.counts[category] += 1;
      return true;
    }

    stop(now) {
      if (this.status === "recording") this.#round.durationMs = this.#elapsed(now);
    }

    clear() {
      this.#round = null;
    }

    events(offset = 0, limit = this.eventCount) {
      return this.#round?.events.slice(offset, offset + limit) ?? [];
    }

    interactionReport() {
      if (this.status !== "stopped" || !this.sample.truth) return null;
      return {
        schemaVersion: 1,
        kind: "botscope-interaction-sample",
        sample: this.sample,
        units: { time: "ms", position: "css-px" },
        durationMs: this.durationMs,
        counts: this.counts,
        events: this.events(),
      };
    }

    evaluationInput() {
      if (this.status !== "stopped" || !this.sample.truth) return null;
      return { schemaVersion: 1, samples: [this.sample], detections: [] };
    }
  }

  return { Capture, categories };
})();

if (typeof module !== "undefined" && module.exports) module.exports = InteractionSampling;
