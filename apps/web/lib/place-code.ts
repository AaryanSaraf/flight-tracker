/** In CSS pixels. The gap is from the middle of the airport's dot, and the margin from the edge of the view. */
export const CODE = { height: 21, gap: 12, margin: 4 };

/**
 * Where the middle of an airport's code goes, in CSS pixels to the right of its dot and down from it. That is
 * below the dot. If the view ends before that, it is beside it, and away from the middle, where the route is.
 */
export function placeCode(
  [x, y]: readonly [x: number, y: number],
  width: number,
  view: { width: number; height: number },
): [right: number, down: number] {
  const [fromSide, fromEnd] = [CODE.margin + width / 2, CODE.margin + CODE.height / 2];
  const fits = (right: number) => x + right >= fromSide && x + right <= view.width - fromSide;
  const below = CODE.gap + CODE.height / 2;
  if (y + below <= view.height - fromEnd)
    return [Math.min(Math.max(x, fromSide), view.width - fromSide) - x, below];
  const outwards = Math.sign(x - view.width / 2 || 1) * (CODE.gap + width / 2);
  return [fits(outwards) ? outwards : -outwards, Math.min(0, view.height - fromEnd - y)];
}
