// Run in a fresh demo session on /pr/acme/ledger-api/2184 with Files open.
// A tall first diff and a previously folded last file exercise the scroll floor.
(async () => {
  const root = document.querySelector("[data-review-scroll]");
  const files = () => [...root.querySelectorAll("[data-file]")];
  const wait = () => new Promise((resolve) => setTimeout(resolve, 500));
  const bounds = (el) => el.getBoundingClientRect();
  const mark = 'button[aria-label="Mark file as viewed"]';
  const expand = 'button[aria-label="Expand file"]';
  const style = document.createElement("style");
  style.textContent = '[data-index="0"] > [data-file] > header + div { min-height: 5000px; }';
  document.head.append(style);
  try {
    await wait();
    const first = files()[0];
    const path = first.dataset.file;
    root.scrollTop = 2400;
    await wait();
    first.querySelector(mark).click();
    await wait();
    first.querySelector(expand).click();
    await wait();
    root.scrollTop = root.scrollHeight;
    await wait();
    root.scrollTop = root.scrollHeight;
    await wait();
    files().filter((file) => file.querySelector(mark)).pop().querySelector(mark).click();
    await wait();
    root.scrollTop = 2400;
    await wait();
    const file = files().find((item) => item.dataset.file === path);
    const header = file.querySelector("header");
    const y = bounds(header).top;
    if (Math.abs(y - bounds(root).top) > 2) throw Error("Expected a sticky header before collapse");
    file.querySelector('button[aria-label="Collapse file"]').click();
    await wait();
    if (!header.isConnected || Math.abs(bounds(header).top - y) > 2 || getComputedStyle(header).visibility === "hidden")
      throw Error("Re-collapsing lost the viewed header");
    if (!file.querySelector(expand) || !file.querySelector('.file-viewed-toggle[aria-pressed="true"]'))
      throw Error("Expected a collapsed, viewed file");
    const top = root.scrollTop;
    root.scrollTop -= 40;
    await wait();
    if (Math.abs(root.scrollTop - top + 40) > 2) throw Error("Scroll snapped back");
  } finally {
    style.remove();
  }
})()
