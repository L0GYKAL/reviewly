// Run in a disposable review with a modified Markdown file in source view.
// Stretch each representation separately so even a short fixture exercises
// a sticky header and a large reduction in file height on the next click.
(async () => {
  const root = document.querySelector("[data-review-scroll]");
  const toggle = root.querySelector('[aria-label="Show rendered Markdown"]');
  const file = toggle.closest("[data-file]");
  const header = toggle.closest("header");
  const bounds = (el) => el.getBoundingClientRect();
  const wait = (ms = 450) => new Promise((resolve) => setTimeout(resolve, ms));
  const style = document.createElement("style");
  document.head.append(style);
  file.setAttribute("data-anchor-test", "");
  try {
    for (const rendered of [true, false]) {
      style.textContent = rendered
        ? '[data-anchor-test] > header + div:not([role="region"]) { min-height: 5000px }'
        : '[data-anchor-test] > [role="region"] { min-height: 5000px }';
      await wait();
      const scale = bounds(root).height / root.offsetHeight;
      root.scrollTop += (bounds(file).top - bounds(root).top) / scale + 2400;
      await wait();
      const y = bounds(header).top;
      if (Math.abs(y - bounds(root).top) > 2) throw Error("Expected sticky file header");
      toggle.click();
      await wait(850);
      if (!header.isConnected || Math.abs(bounds(header).top - y) > 2 || getComputedStyle(header).visibility === "hidden")
        throw Error("Lost file header switching to " + (rendered ? "Markdown" : "source"));
      const preview = file.querySelector('[aria-label="Rendered Markdown"]');
      if (Boolean(preview) !== rendered) throw Error("Wrong view");
      if (preview) {
        for (const label of ["Show current only", "Show changes"]) {
          const findButton = () => [...preview.querySelectorAll("button")].find((b) => b.textContent === label);
          for (let i = 0; i < 50 && !findButton(); i++) await wait(100);
          const button = findButton();
          if (!button) throw Error("Missing " + label + " in " + preview.textContent.slice(0, 100));
          button.click();
          await wait();
          if (Math.abs(bounds(header).top - y) > 2) throw Error("Lost header on " + label);
        }
      }
      const top = root.scrollTop;
      root.scrollTop -= 30;
      await wait();
      if (Math.abs(root.scrollTop - top + 30) > 2) throw Error("Unexpected scroll snap");
    }
  } finally {
    file.removeAttribute("data-anchor-test");
    style.remove();
  }
})()
