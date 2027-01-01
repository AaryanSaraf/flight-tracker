import { expect, test } from "vitest";
import { CODE, placeCode } from "../lib/place-code.ts";

const PHONE = { width: 390, height: 310 };
const WIDTH = 38;

test("a code is below its airport's dot", () => {
  expect(placeCode([200, 100], WIDTH, PHONE)).toEqual([0, CODE.gap + CODE.height / 2]);
});

test("at the bottom it is beside the dot, away from the middle", () => {
  const [right, down] = placeCode([278, 292], WIDTH, PHONE);
  expect(right).toBe(CODE.gap + WIDTH / 2);
  expect(down).toBe(0);
  expect(placeCode([112, 292], WIDTH, PHONE)[0]).toBe(-right);
  expect(placeCode([195, 292], WIDTH, PHONE)[0]).toBe(right);
});

test("in a corner it is on the side where there is room", () => {
  expect(placeCode([380, 300], WIDTH, PHONE)[0]).toBeLessThan(0);
  expect(placeCode([10, 300], WIDTH, PHONE)[0]).toBeGreaterThan(0);
});

test("wherever the dot is, all of its code is in view and none of it on the dot", () => {
  for (let x = 0; x <= PHONE.width; x += 5)
    for (let y = 0; y <= PHONE.height; y += 5) {
      const [right, down] = placeCode([x, y], WIDTH, PHONE);
      expect(x + right - WIDTH / 2).toBeGreaterThanOrEqual(0);
      expect(x + right + WIDTH / 2).toBeLessThanOrEqual(PHONE.width);
      expect(y + down + CODE.height / 2).toBeLessThanOrEqual(PHONE.height);
      const apart = Math.max(Math.abs(right) - WIDTH / 2, Math.abs(down) - CODE.height / 2);
      expect(apart).toBeGreaterThanOrEqual(CODE.gap);
    }
});
