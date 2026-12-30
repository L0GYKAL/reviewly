import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";

export type ReviewMode = "active" | "quiet" | "sleep";
const millionUnits = 1024 * 1024;
export const limits = {
  active: { units: 8 * millionUnits, age: 5 * 60_000, overscan: 2 },
  quiet: { units: millionUnits, age: 60_000, overscan: 1 },
  sleep: { units: 0, age: 0, overscan: 0 },
};

// Use available memory (including reclaimable pages), with separate recovery
// thresholds so one cache eviction can't immediately restart speculative work.
export function pressure(available: number, previous: ReviewMode, stalls = 0): ReviewMode {
  // PSI full measures system-wide stalls that MemAvailable alone can miss.
  if (stalls >= 10 || (previous === "sleep" && stalls >= 5)) return "sleep";
  if (available < 512 || (previous === "sleep" && available < 768)) return "sleep";
  if (stalls >= 3 || (previous !== "active" && stalls >= 2)) return "quiet";
  if (available < 1024 || (previous !== "active" && available < 1280)) return "quiet";
  return "active";
}

export function reviewMode(ram: ReviewMode, idle: number, hidden: boolean, focused: boolean): ReviewMode {
  if (hidden || idle >= 300_000 || ram === "sleep") return "sleep";
  return !focused || idle >= 60_000 || ram === "quiet" ? "quiet" : "active";
}

// Continue low-frequency checks under pressure while the user is reading.
export function poll(mode: ReviewMode, ms: number) {
  return mode === "active" ? ms : Math.max(ms, mode === "quiet" ? 30_000 : 120_000);
}

let mode: ReviewMode = "active";
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const currentMode = () => mode;
export const useReviewMode = () => useSyncExternalStore(subscribe, currentMode);

export function sampleDelay(ram: ReviewMode) {
  return ram === "active" ? 2000 : 1000;
}

export function monitorReviews(trim: (mode: ReviewMode) => void) {
  let last = Date.now();
  let ram: ReviewMode = "active";
  let sampling = false;
  function update() {
    const next = reviewMode(ram, Date.now() - last, document.hidden, document.hasFocus());
    if (mode === next) return;
    mode = next;
    trim(mode);
    listeners.forEach((listener) => listener());
  }
  function wake() {
    last = Date.now();
    if (mode !== "active") update();
  }
  let timer: number | undefined;
  let lastTrim = 0;
  async function sample() {
    window.clearTimeout(timer);
    update();
    if (sampling || document.hidden || !("__TAURI_INTERNALS__" in window)) return;
    sampling = true;
    try {
      const reading = await invoke<[number, number] | null>("memory_reading");
      if (reading !== null) ram = pressure(reading[0], ram, reading[1]);
    } catch {
      // Keep the last known pressure level during a transient IPC failure.
    } finally {
      sampling = false;
      const before = mode;
      update();
      if (before !== mode) lastTrim = Date.now();
      else if (Date.now() - lastTrim >= 15_000) {
        trim(mode);
        lastTrim = Date.now();
      }
      if (!document.hidden) timer = window.setTimeout(sample, sampleDelay(ram));
    }
  }
  for (const event of ["pointerdown", "keydown", "scroll", "wheel", "focus"]) {
    window.addEventListener(event, wake, { capture: true, passive: true });
  }
  window.addEventListener("blur", update);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) last = Date.now();
    void sample();
  });
  void sample();
}
