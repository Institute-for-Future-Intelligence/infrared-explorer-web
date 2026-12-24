import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { PictureRotation } from '../../../measure/core/pictureRotation';
import { Pill, pillBoxes, shownPoint, spreadPills, storedBox } from './thermometerLabels';

// Where the thermometers' labels stand on the frame (thermometerLabels.ts): each under its own glyph while
// that is in no one's way, and clear of the others where it is not.

const FRAME = { frameW: 300, frameH: 400 };
// A pill 60 × 20 of the thermometer at (x, y).
const pill = (index: number, x: number, y: number, over: Partial<Pill> = {}): Pill => ({
  index,
  x,
  y,
  w: 60,
  h: 20,
  ...FRAME,
  ...over,
});
const overlapping = (pills: Record<string, Pill>) => {
  const boxes = pillBoxes(pills).map((p) => p.box);
  const out: [number, number][] = [];
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push([i, j]);
    }
  return out;
};

describe('the thermometers’ labels keep clear of one another', () => {
  test('a label in no one’s way stays where it is', () => {
    assert.deepEqual(spreadPills({ a: pill(0, 50, 50) }), { a: 0 });
    assert.deepEqual(spreadPills({ a: pill(0, 50, 50), b: pill(1, 150, 50), c: pill(2, 50, 120) }), {
      a: 0,
      b: 0,
      c: 0,
    });
    assert.deepEqual(spreadPills({}), {});
  });

  test('one that is steps down, a label’s height at a time; the earlier thermometer keeps its place', () => {
    // Two at the same height, 20 px apart: their labels, 60 px wide, would lie one on the other.
    const pills = { a: pill(0, 100, 100), b: pill(1, 120, 100) };
    assert.deepEqual(spreadPills(pills), { a: 0, b: 23 });
    assert.deepEqual(overlapping(pills), []);
    // Whichever is listed first: the place among the thermometers decides, not the order they report in.
    assert.deepEqual(spreadPills({ b: pill(1, 120, 100), a: pill(0, 100, 100) }), { a: 0, b: 23 });
    // A third on the two: a step further.
    const three = { ...pills, c: pill(2, 110, 100) };
    assert.deepEqual(spreadPills(three), { a: 0, b: 23, c: 46 });
    assert.deepEqual(overlapping(three), []);
  });

  test('a label that has to move never takes the place a later one has by right', () => {
    // b is on a; right under them stands c, in no one's way: b steps past c's label, not onto it.
    const pills = { a: pill(0, 100, 100), b: pill(1, 120, 100), c: pill(2, 110, 123) };
    const shifts = spreadPills(pills);
    assert.equal(shifts.a, 0);
    assert.equal(shifts.c, 0);
    assert.ok(shifts.b > 23, `b ${shifts.b}`);
    assert.deepEqual(overlapping(pills), []);
  });

  test('where the frame ends under it, it goes over its glyph', () => {
    // 15 px from the bottom edge: no room for a second label under the first.
    const pills = { a: pill(0, 100, 370), b: pill(1, 120, 370) };
    const { a, b } = spreadPills(pills);
    assert.equal(a, 0);
    assert.ok(b < 0, `b ${b}`);
    assert.deepEqual(overlapping(pills), []);
    // (Its top is over the glyph, which reaches 22 px above the probe point.)
    const [, moved] = pillBoxes(pills);
    assert.ok(moved.box.y + moved.box.h <= 370 - 22, `bottom ${moved.box.y + moved.box.h}`);
  });

  test('one with no place free stays where it was', () => {
    // A frame no taller than a label and its glyph: nowhere to go.
    const tight = { frameW: 300, frameH: 60 };
    const pills = { a: pill(0, 100, 30, tight), b: pill(1, 120, 30, tight) };
    assert.deepEqual(spreadPills(pills), { a: 0, b: 0 });
  });
});

describe('the frame as shown and the frame as stored', () => {
  const W = 300;
  const H = 400;
  const turns: PictureRotation[] = [0, 90, 180, 270];

  test('a probe point is where the turned frame shows it', () => {
    // The stored frame's top-left corner, turned.
    assert.deepEqual(shownPoint(0, 0, W, H, 0), { x: 0, y: 0, frameW: W, frameH: H });
    assert.deepEqual(shownPoint(0, 0, W, H, 90), { x: H, y: 0, frameW: H, frameH: W });
    assert.deepEqual(shownPoint(0, 0, W, H, 180), { x: W, y: H, frameW: W, frameH: H });
    assert.deepEqual(shownPoint(0, 0, W, H, 270), { x: 0, y: W, frameW: H, frameH: W });
  });

  test('a box of the shown frame, back on the stored one, is about the same point', () => {
    for (const turn of turns) {
      const p = shownPoint(0.2, 0.7, W, H, turn);
      // A box 60 × 20 whose middle is the point, as shown: stored, its middle is the stored point.
      const b = storedBox({ x: p.x - 30, y: p.y - 10, w: 60, h: 20 }, p.frameW, p.frameH, turn);
      assert.ok(Math.abs(b.x + b.w / 2 - 0.2 * W) < 1e-9, `x at ${turn}`);
      assert.ok(Math.abs(b.y + b.h / 2 - 0.7 * H) < 1e-9, `y at ${turn}`);
      // On its side, its width and height change places.
      assert.deepEqual([b.w, b.h], turn === 90 || turn === 270 ? [20, 60] : [60, 20], `size at ${turn}`);
    }
  });
});
