import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { VirtualSensor } from '../../../measure/core/virtualSensors';
import { LabelPlace, PILL_H, labelBox, sensorLabelPlace, spreadLabels } from './sensorLabels';

// Where the sensors' labels stand on the frame (sensorLabels.ts): each in its own place while that is in
// no one's way, and clear of the others where it is not.

// (No canvas to measure text with here: a label is as wide as its letters are many.)
(globalThis as { document?: unknown }).document = { createElement: () => ({ getContext: () => null }) };

const W = 400;
const H = 300;
const STEP = PILL_H + 3;
// A label 60 px wide at a place, of a sensor whose middle is 40 px under it.
const at = (lx: number, ly: number, of = { x: lx, y: ly + 40 }): LabelPlace => ({
  lx,
  ly,
  pillW: 60,
  nameW: 14,
  nameGap: 6,
  of,
});
const overlap = (a: LabelPlace, b: LabelPlace) => {
  const p = labelBox(a, 0);
  const q = labelBox(b, 0);
  return p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
};

describe('labels keep clear of one another', () => {
  test('a label in no one’s way stays where it is', () => {
    const places = [at(100, 100), at(300, 100), at(100, 200)];
    assert.deepEqual(spreadLabels(places, 0, W, H), places);
  });

  test('of two sensors on one region the second steps off, away from the region', () => {
    const [first, second] = spreadLabels([at(200, 100), at(200, 100)], 0, W, H);
    assert.deepEqual(first, at(200, 100));
    assert.equal(second.lx, 200);
    assert.equal(second.ly, 100 - STEP);
  });

  test('several stand one over the other, none on another', () => {
    const out = spreadLabels([at(200, 150), at(200, 150), at(200, 150), at(210, 152)], 0, W, H);
    assert.deepEqual(
      out.map((p) => p.ly),
      // (The last, 2 px lower, would stand a pixel from the third at its third step: it takes a fourth.)
      [150, 150 - STEP, 150 - 2 * STEP, 152 - 4 * STEP],
    );
    for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++) assert.ok(!overlap(out[i], out[j]), `${i} is on ${j}`);
  });

  test('a label that moves does not take the place a later one has to itself', () => {
    // The third's own place is where the second would step to.
    const out = spreadLabels([at(200, 150), at(200, 150), at(200, 150 - STEP)], 0, W, H);
    assert.equal(out[2].ly, 150 - STEP);
    assert.equal(out[1].ly, 150 - 2 * STEP);
  });

  test('at the edge of the frame it goes back over its sensor', () => {
    // No room above: the frame ends there.
    const top = PILL_H / 2 + 2;
    const [, second] = spreadLabels([at(200, top), at(200, top)], 0, W, H);
    assert.equal(second.ly, top + STEP);
  });

  test('a label under its sensor steps down, away from it', () => {
    const under = (ly: number) => at(200, ly, { x: 200, y: ly - 40 });
    const [, second] = spreadLabels([under(150), under(150)], 0, W, H);
    assert.equal(second.ly, 150 + STEP);
  });

  test('on a frame shown on its side the labels step across the layer', () => {
    // Turned, a label is tall in the layer's own px: its short side is along x.
    const [first, second] = spreadLabels(
      [at(200, 150, { x: 240, y: 150 }), at(200, 150, { x: 240, y: 150 })],
      90,
      W,
      H,
    );
    assert.equal(first.lx, 200);
    assert.equal(second.ly, 150);
    assert.equal(second.lx, 200 - STEP);
  });

  test('where nothing is free a label stays', () => {
    // A frame one label high.
    const out = spreadLabels([at(200, 12), at(200, 12)], 0, W, PILL_H + 4);
    assert.equal(out[1].ly, 12);
  });
});

describe('where a label stands by itself', () => {
  const box = (over: Partial<VirtualSensor> = {}) =>
    ({ id: 's', kind: 'isoArea', x1: 0.25, y1: 0.4, x2: 0.75, y2: 0.8, ...over }) as VirtualSensor;

  test('over a region, at its middle', () => {
    const place = sensorLabelPlace(box(), 'S1', 'A 12 %', W, H);
    assert.equal(place.lx, 200);
    assert.equal(place.ly, 0.4 * H - 15);
    assert.deepEqual(place.of, { x: 200, y: 0.6 * H });
  });

  test('under a region that reaches the top of the frame', () => {
    const place = sensorLabelPlace(box({ y1: 0.02 }), 'S1', 'A 12 %', W, H);
    assert.equal(place.ly, 0.8 * H + 15);
  });

  test('a label with no name — the length scale’s — keeps no room for one', () => {
    const scale = { id: 'l', kind: 'scale', x1: 0.2, y1: 0.5, x2: 0.6, y2: 0.5 } as VirtualSensor;
    const named = sensorLabelPlace(scale, 'S1', '10 cm', W, H);
    const bare = sensorLabelPlace(scale, '', '10 cm', W, H);
    assert.equal(bare.nameGap, 0);
    assert.equal(bare.nameW, 0);
    assert.ok(bare.pillW < named.pillW);
  });

  test('held inside the frame', () => {
    const place = sensorLabelPlace(box({ x1: 0.9, x2: 1 }), 'S1', 'A 100.0 % (T < 5 °C)', W, H);
    assert.ok(place.lx + place.pillW / 2 <= W);
  });
});
