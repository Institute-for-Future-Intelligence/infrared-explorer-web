import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Poly, Pt, apart, boxPoly } from '../instruments/labelGeometry';
import { Hung, spreadHung } from './lineLabels';

// Where the lines' labels stand on the frame (lineLabels.ts): each in its own place while that is in no
// one's way, and clear of the thermometers' labels and of one another where it is not.

const W = 400;
const H = 300;
// A label 50 × 14 whose top-left corner is (x, y), of something `anchor` (20 px over its middle unless said).
const label = (id: string, x: number, y: number, more: Partial<Hung> = {}): Hung => ({
  id,
  quad: boxPoly({ x, y, w: 50, h: 14 }),
  anchor: { x: x + 25, y: y - 13 },
  ...more,
});
const placed = (labels: Hung[], shifts: Pt[]): Poly[] =>
  labels.map((l, i) => l.quad.map((p) => ({ x: p.x + shifts[i].x, y: p.y + shifts[i].y })));
const clear = (polys: Poly[], gap = 3) => {
  for (let i = 0; i < polys.length; i++)
    for (let j = i + 1; j < polys.length; j++) if (!apart(polys[i], polys[j], gap)) return false;
  return true;
};

describe('the lines’ labels keep clear', () => {
  test('a label in no one’s way stays where it is', () => {
    const labels = [label('a', 50, 50), label('b', 200, 50)];
    assert.deepEqual(spreadHung(labels, [], W, H), [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ]);
    assert.deepEqual(spreadHung([], [], W, H), []);
  });

  test('of one another: the later line’s steps away from what it is the label of', () => {
    const labels = [label('a', 100, 100), label('b', 120, 104)];
    const shifts = spreadHung(labels, [], W, H);
    assert.deepEqual(shifts[0], { x: 0, y: 0 });
    // Its anchor is right over it: straight down, by its height and the room between two.
    assert.equal(shifts[1].x, 0);
    assert.equal(shifts[1].y, 17);
    assert.ok(clear(placed(labels, shifts)));
  });

  test('of what stands on the frame already, which moves for no line', () => {
    const thermometer = boxPoly({ x: 90, y: 95, w: 70, h: 20 });
    const labels = [label('a', 100, 100)];
    const shifts = spreadHung(labels, [thermometer], W, H);
    assert.ok(shifts[0].y > 0);
    assert.ok(apart(placed(labels, shifts)[0], thermometer, 3));
  });

  test('a label that lies along its line slides along it before it steps away', () => {
    const slides = [
      { x: 90, y: 0 },
      { x: -90, y: 0 },
    ];
    const labels = [label('a', 100, 100), label('b', 130, 100, { slides })];
    assert.deepEqual(spreadHung(labels, [], W, H)[1], { x: 90, y: 0 });
    // The first place along it taken too: the other way.
    const blocked = boxPoly({ x: 215, y: 95, w: 60, h: 24 });
    assert.deepEqual(spreadHung(labels, [blocked], W, H)[1], { x: -90, y: 0 });
    // And both: away from its line, as a label that cannot slide.
    const other = boxPoly({ x: 35, y: 95, w: 60, h: 24 });
    const shift = spreadHung(labels, [blocked, other], W, H)[1];
    assert.equal(shift.x, 0);
    assert.ok(shift.y > 0);
  });

  test('to the other side of what it is the label of, where its own side has no room', () => {
    // Under its anchor and right at the bottom edge, with a label already there: over the anchor.
    const labels = [label('a', 100, 280), label('b', 110, 282)];
    const shifts = spreadHung(labels, [], W, H);
    assert.ok(shifts[1].y < 0, `y ${shifts[1].y}`);
    assert.ok(clear(placed(labels, shifts)));
    // All of it on the frame.
    assert.ok(placed(labels, shifts)[1].every((p) => p.y >= 0 && p.y <= H));
  });

  test('a label that has to move never takes the place a later one has by right', () => {
    const labels = [label('a', 100, 100), label('b', 110, 104), label('c', 105, 121)];
    const shifts = spreadHung(labels, [], W, H);
    assert.deepEqual(shifts[0], { x: 0, y: 0 });
    assert.deepEqual(shifts[2], { x: 0, y: 0 });
    assert.ok(clear(placed(labels, shifts)));
  });

  test('one with no place free stays where it was', () => {
    // A frame its own size: nowhere to go.
    const labels = [label('a', 0, 0), label('b', 0, 0)];
    assert.deepEqual(spreadHung(labels, [], 50, 14)[1], { x: 0, y: 0 });
  });
});
