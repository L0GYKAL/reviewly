import { expect, test } from "bun:test";
import { paintFileHeaders } from "@/features/pr/file-headers";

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
