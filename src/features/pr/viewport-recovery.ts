import { observeElementRect, type Virtualizer } from "@tanstack/react-virtual";

type Listener = (visible: boolean) => void;

export function chunkInRange(viewport: Pick<DOMRect, "top" | "bottom">, chunk: Pick<DOMRect, "top" | "bottom">) {
  return chunk.bottom >= viewport.top - 420 && chunk.top <= viewport.bottom + 420;
}

// WebKit can miss table intersections or deliver old entries after a tab wakes.
// Use the observer as a fast signal, not as the only way to reveal code.
const panes = new WeakMap<Element, {
  observer?: IntersectionObserver;
  listeners: Map<Element, Listener>;
}>();

export function checkChunks(root: Element) {
  const pane = panes.get(root);
  if (!pane) return;
  const viewport = root.getBoundingClientRect();
  if (viewport.bottom <= viewport.top) return;
  for (const [chunk, notify] of pane.listeners) {
    notify(chunkInRange(viewport, chunk.getBoundingClientRect()));
  }
}

export function observeChunk(root: Element, chunk: Element, onChange: Listener) {
  let pane = panes.get(root);
  if (!pane) {
    const listeners = new Map<Element, Listener>();
    const observer = typeof IntersectionObserver === "undefined" ? undefined :
      new IntersectionObserver((entries) => {
        const viewport = root.getBoundingClientRect();
        if (viewport.bottom <= viewport.top) return;
        for (const entry of entries) {
          listeners.get(entry.target)?.(chunkInRange(viewport, entry.target.getBoundingClientRect()));
        }
      }, { root, rootMargin: "420px 0px" });
    pane = { observer, listeners };
    panes.set(root, pane);
  }
  const { observer, listeners } = pane;
  let previous: boolean | undefined;
  listeners.set(chunk, (visible) => {
    if (previous !== visible) {
      previous = visible;
      onChange(visible);
    }
  });
  // A file can mount after the last scroll event, for example when a
  // delayed diff resolves or a fold opens. Populate visible rows immediately.
  const viewport = root.getBoundingClientRect();
  if (viewport.bottom > viewport.top) {
    listeners.get(chunk)?.(chunkInRange(viewport, chunk.getBoundingClientRect()));
  }
  observer?.observe(chunk);
  return () => {
    observer?.unobserve(chunk);
    listeners.delete(chunk);
    if (!listeners.size) {
      observer?.disconnect();
      panes.delete(root);
    }
  };
}

// A throttled trailing check is independent of requestAnimationFrame, which
// can be suspended. No continuous polling and no writes to the scroll offset.
export function watchViewport(root: HTMLElement, check: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      if (root.clientHeight > 0 && !document.hidden) check();
    }, 96);
  };
  const events = ["focus", "pageshow", "resize"];
  for (const name of events) window.addEventListener(name, schedule);
  document.addEventListener("visibilitychange", schedule);
  root.addEventListener("scroll", schedule, { passive: true });
  root.addEventListener("click", schedule);
  schedule();
  return () => {
    clearTimeout(timer);
    for (const name of events) window.removeEventListener(name, schedule);
    document.removeEventListener("visibilitychange", schedule);
    root.removeEventListener("scroll", schedule);
    root.removeEventListener("click", schedule);
  };
}

export function observeReviewRect(
  list: Virtualizer<HTMLDivElement, HTMLDivElement>,
  update: (rect: { width: number; height: number }) => void,
) {
  const root = list.scrollElement;
  if (!root) return;
  const refresh = () => {
    const width = root.clientWidth;
    const height = root.clientHeight;
    if (width && height && (width !== list.scrollRect?.width || height !== list.scrollRect?.height)) {
      update({ width, height });
    }
  };
  const stop = observeElementRect(list, refresh);
  const stopRecovery = watchViewport(root, refresh);
  return () => { stop?.(); stopRecovery(); };
}
