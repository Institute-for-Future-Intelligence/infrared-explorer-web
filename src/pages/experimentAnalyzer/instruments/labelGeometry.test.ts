import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Poly, apart, boxPoly } from './labelGeometry';

// What "clear of one another" is, for the labels on the frame (labelGeometry.ts).

const box = (x: number, y: number, w = 40, h = 16) => boxPoly({ x, y, w, h });
// A box 40 × 16 about a point, turned `deg` about it.
const turned = (cx: number, cy: number, deg: number): Poly => {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  return [
    [-20, -8],
    [20, -8],
    [20, 8],
    [-20, 8],
  ].map(([x, y]) => ({ x: cx + x * c - y * s, y: cy + x * s + y * c }));
};

describe('two labels are clear of one another', () => {
  test('upright: apart on one axis or on the other', () => {
    assert.equal(apart(box(0, 0), box(50, 0)), true, 'side by side');
    assert.equal(apart(box(0, 0), box(0, 20)), true, 'one under the other');
    assert.equal(apart(box(0, 0), box(30, 10)), false, 'one on the other');
    assert.equal(apart(box(0, 0), box(10, 4, 5, 5)), false, 'one inside the other');
  });

  test('with room kept between them', () => {
    // 10 px between the two.
    assert.equal(apart(box(0, 0), box(50, 0), 10), true);
    assert.equal(apart(box(0, 0), box(50, 0), 11), false);
    // Touching is clear of one another only where no room is asked for.
    assert.equal(apart(box(0, 0), box(40, 0)), true);
    assert.equal(apart(box(0, 0), box(40, 0), 1), false);
  });

  test('turned: by its own sides, not by the upright box about it', () => {
    // A label lying at 45° near an upright one's corner: the boxes about the two overlap, the labels do not.
    const slanted = turned(60, 40, 45);
    assert.equal(apart(box(0, 0), slanted), true);
    // Moved onto it, it is in its way.
    assert.equal(apart(box(0, 0), turned(34, 14, 45)), false);
    // Two lying along the same slope, one beside the other.
    assert.equal(apart(turned(0, 0, 30), turned(-10, 17.4, 30), 3), true);
    assert.equal(apart(turned(0, 0, 30), turned(-5, 8.7, 30), 3), false);
  });

  test('a shape with no size is in no one’s way unless it is on a label', () => {
    const dot: Poly = [
      { x: 100, y: 100 },
      { x: 100, y: 100 },
    ];
    assert.equal(apart(box(0, 0), dot), true);
  });
});
