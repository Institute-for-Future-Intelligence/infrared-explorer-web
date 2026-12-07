import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALIGN_RANGE,
  alignFractions,
  alignSteps,
  sameShift,
  seenShift,
  shiftFieldsOf,
  toAlignStep,
  withSeenShift,
} from './align';

describe('Align: the sliders’ steps', () => {
  it('counts in tenths of a percent of the picture, inside the reach', () => {
    assert.equal(toAlignStep(0.037), 37);
    assert.equal(toAlignStep(-0.0124), -12);
    assert.equal(toAlignStep(0.5), ALIGN_RANGE);
    assert.equal(toAlignStep(-0.5), -ALIGN_RANGE);
    assert.deepEqual(alignSteps(null), { x: 0, y: 0 });
    assert.deepEqual(alignSteps({ x: 0.02, y: -0.01 }), { x: 20, y: -10 });
    assert.deepEqual(alignFractions({ x: 20, y: -10 }), { x: 0.02, y: -0.01 });
  });

  it('treats no shift and a zero shift as the same place', () => {
    assert.equal(sameShift(null, { x: 0, y: 0 }), true);
    assert.equal(sameShift(undefined, null), true);
    assert.equal(sameShift({ x: 1, y: 0 }, null), false);
    assert.equal(sameShift({ x: 1, y: 2 }, { x: 1, y: 2 }), true);
  });
});

describe('Align: a capture shown turned', () => {
  it('reads the stored shift as it lies on the picture on screen', () => {
    assert.deepEqual(seenShift({ x: 10, y: 3 }, 0), { x: 10, y: 3 });
    assert.deepEqual(seenShift({ x: 10, y: 3 }, 90), { x: -3, y: 10 });
    assert.deepEqual(seenShift({ x: 10, y: 3 }, 180), { x: -10, y: -3 });
    assert.deepEqual(seenShift({ x: 10, y: 3 }, 270), { x: 3, y: -10 });
    // (A turned zero is 0, not −0.)
    assert.equal(Object.is(seenShift({ x: 0, y: 0 }, 180).x, 0), true);
  });

  it('moves the screen’s direction whichever way up the capture is', () => {
    for (const r of [0, 90, 180, 270] as const) {
      const stored = withSeenShift({ x: 10, y: 3 }, r, 'x', 25);
      const seen = seenShift(stored, r);
      assert.equal(seen.x, 25, `across at ${r}`);
      assert.equal(seen.y, seenShift({ x: 10, y: 3 }, r).y, `down untouched at ${r}`);
    }
    // Turned a quarter, the screen's "across" is the stored picture's "down" (and the other way round).
    assert.deepEqual(withSeenShift({ x: 0, y: 0 }, 90, 'x', 25), { x: 0, y: -25 });
    assert.deepEqual(withSeenShift({ x: 0, y: 0 }, 90, 'y', 25), { x: 25, y: 0 });
  });
});

describe('Align: what the document takes', () => {
  it('a recording: visibleShift, or the key’s removal', () => {
    assert.deepEqual(shiftFieldsOf({}, { 0: { x: 0.02, y: -0.01 } }, 0), { visibleShift: { x: 0.02, y: -0.01 } });
    assert.deepEqual(shiftFieldsOf({ visibleShift: { x: 0.02, y: 0 } }, { 0: { x: 0, y: 0 } }, 0), {
      visibleShift: null,
    });
  });

  it('nothing when it stands where the document has it', () => {
    assert.equal(shiftFieldsOf({}, {}, 0), null);
    assert.equal(shiftFieldsOf({}, { 0: { x: 0, y: 0 } }, 0), null);
    assert.equal(shiftFieldsOf({ visibleShift: { x: 0.02, y: 0 } }, { 0: { x: 0.02, y: 0 } }, 0), null);
    assert.equal(shiftFieldsOf({ photoVisibleShifts: [null, { x: 0.03, y: 0 }] }, { 1: { x: 0.03, y: 0 } }, 2), null);
    assert.equal(shiftFieldsOf({}, { 0: { x: 0, y: 0 } }, 3), null);
  });

  it('a photo set: one entry a photo, null where a photo is as captured', () => {
    assert.deepEqual(shiftFieldsOf({}, { 1: { x: 0.03, y: 0 } }, 3), {
      photoVisibleShifts: [null, { x: 0.03, y: 0 }, null],
    });
    // The other photos keep theirs; several photos aligned in one sitting all go.
    assert.deepEqual(
      shiftFieldsOf(
        { photoVisibleShifts: [{ x: 0.01, y: 0.01 }, null, null] },
        { 1: { x: 0.03, y: 0 }, 2: { x: 0, y: -0.05 } },
        3,
      ),
      {
        photoVisibleShifts: [
          { x: 0.01, y: 0.01 },
          { x: 0.03, y: 0 },
          { x: 0, y: -0.05 },
        ],
      },
    );
    // The last aligned photo put back: the key goes.
    assert.deepEqual(shiftFieldsOf({ photoVisibleShifts: [null, { x: 0.03, y: 0 }] }, { 1: { x: 0, y: 0 } }, 2), {
      photoVisibleShifts: null,
    });
  });

  it('keeps a shift inside the limit', () => {
    assert.deepEqual(shiftFieldsOf({}, { 0: { x: 0.5, y: -0.5 } }, 0), { visibleShift: { x: 0.12, y: -0.12 } });
  });
});
