import { expect, test } from "bun:test";
import { poll, pressure, reviewMode } from "../src/lib/review-activity";

test("available RAM has recovery margins", () => {
  expect(pressure(1023, "active")).toBe("quiet");
  expect(pressure(1100, "quiet")).toBe("quiet");
  expect(pressure(511, "quiet")).toBe("sleep");
  expect(pressure(700, "sleep")).toBe("sleep");
  expect(pressure(800, "sleep")).toBe("quiet");
  expect(pressure(1280, "quiet")).toBe("active");
});

test("focus and activity recover only when RAM permits", () => {
  expect(reviewMode("active", 0, true, true)).toBe("sleep");
  expect(reviewMode("active", 0, false, false)).toBe("quiet");
  expect(reviewMode("active", 60_000, false, true)).toBe("quiet");
  expect(reviewMode("active", 300_000, false, true)).toBe("sleep");
  expect(reviewMode("active", 0, false, true)).toBe("active");
  expect(reviewMode("sleep", 0, false, true)).toBe("sleep");
  expect(poll("active", 3000)).toBe(3000);
  expect(poll("quiet", 3000)).toBe(30_000);
  expect(poll("sleep", 3000)).toBe(120_000);
  expect(poll("quiet", 120_000)).toBe(120_000);
});
