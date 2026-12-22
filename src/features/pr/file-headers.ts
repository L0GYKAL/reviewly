import { fileReadingPercent } from "./virtual-diff";

// Share the pane's scroll frame. Read layout before writing, and never update
// React state, review storage, or the scroll position for reading progress.
export function paintFileHeaders(root: HTMLElement, list: HTMLElement) {
  const viewport = root.getBoundingClientRect();
  const visibility: Array<{ header: HTMLElement; value: string }> = [];
  const changes: Array<{ meter: HTMLElement; percent: number }> = [];
  for (const item of list.children) {
    const section = item.lastElementChild;
    const header = section?.firstElementChild as HTMLElement | null;
    const body = header?.nextElementSibling;
    if (!section || !header) continue;
    const box = header.getBoundingClientRect();
    if (box.bottom <= viewport.top || box.top >= viewport.bottom) continue;
    // WebKit can deliver stale intersection bounds when a sticky header re-enters
    // at fractional zoom. Only hide it when its own section has run out of room.
    const clipped = box.top <= viewport.top + 1 &&
      section.getBoundingClientRect().bottom < viewport.top + box.height - 0.5;
    const value = clipped ? "hidden" : "";
    if (header.style.visibility !== value) visibility.push({ header, value });
    if (!body || clipped) continue;
    const meter = header.querySelector<HTMLElement>("[data-reading-progress]");
    if (!meter) continue;
    // The final expand button is below the last readable line. Walk the
    // table edge only, even for a diff with thousands of rows.
    const table = body.firstElementChild;
    const last = table?.tagName === "TABLE" ? table.lastElementChild?.lastElementChild : null;
    const content = body.getBoundingClientRect();
    const bottom = last?.hasAttribute("data-context-control") ? last.getBoundingClientRect().top : content.bottom;
    const start = viewport.top + box.height;
    const percent = fileReadingPercent(content.top - start, bottom - start, viewport.bottom - start);
    if (meter.getAttribute("aria-valuenow") !== String(percent)) changes.push({ meter, percent });
  }
  for (const { header, value } of visibility) header.style.visibility = value;
  for (const { meter, percent } of changes) {
    meter.setAttribute("aria-valuenow", String(percent));
    meter.style.setProperty("--read", String(percent / 100));
    meter.firstElementChild!.textContent = `${percent}%`;
  }
}

/** After a fold, update the mounted rows before paint. WebKit's resize events
 * can arrive several frames late or describe an earlier open/closed state. */
export function syncFileHeights(
  list: HTMLElement,
  items: readonly { index: number; size: number }[],
  resize: (index: number, height: number) => void,
) {
  const changes: Array<[number, number]> = [];
  // Only inspect direct children, never scan through the code rows.
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const row = list.children[i] as HTMLElement | undefined;
    if (!row || Number(row.dataset.index) !== item.index) continue;
    const height = row.offsetHeight;
    if (height && height !== item.size) changes.push([item.index, height]);
  }
  for (const [index, height] of changes) resize(index, height);
}
