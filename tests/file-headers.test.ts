import { expect, test } from "bun:test";
import { paintFileHeaders, syncFileHeights } from "@/features/pr/file-headers";

test("the first header reappears when scrolling back from the next file at fractional zoom", () => {
  const root = { getBoundingClientRect: () => ({ top: 123.22, bottom: 800 }) };
  let bottom = 136;
  const header = {
    style: { visibility: "" },
    getBoundingClientRect: () => ({ top: Math.min(123.22, bottom - 36), bottom: Math.min(159.22, bottom), height: 36 }),
    nextElementSibling: {},
    querySelector: () => null, // Folded files have no progress meter.
  };
  const section = { firstElementChild: header, getBoundingClientRect: () => ({ bottom }) };
  const list = { children: [{ lastElementChild: section }] };
  const paint = () => paintFileHeaders(root as HTMLElement, list as unknown as HTMLElement);
  paint();
  expect(header.style.visibility).toBe("hidden");
  bottom = 525.51;
  paint();
  expect(header.style.visibility).toBe("");
  expect(root).not.toHaveProperty("scrollTop");
});

test("collapsing, marking viewed and reopening update neighboring rows before resize delivery", () => {
  const heights = new Map([[7, 100], [8, 2826], [9, 400]]);
  const list = {
    children: [...heights.keys()].map((index) => ({
      dataset: { index: String(index) },
      get offsetHeight() { return heights.get(index); },
    })),
  };
  const rows = [...heights].map(([index, size]) => ({ index, size }));
  const resized: number[] = [];
  const sync = () => syncFileHeights(list as unknown as HTMLElement, rows, (index, size) => {
    rows.find((row) => row.index === index)!.size = size;
    resized.push(index);
  });
  for (const height of [100, 2826, 100]) {
    heights.set(8, height);
    sync();
    expect(rows[1].size).toBe(height);
  }
  heights.delete(7);
  heights.set(9, 0);
  sync();
  expect(resized).toEqual([8, 8, 8]);
  expect(rows[2].size).toBe(400);
});
