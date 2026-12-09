import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TemperatureUnit } from '../types';
import {
  SCALE_LOCK_CEILING_C,
  SCALE_LOCK_FLOOR_C,
  pinnedScale,
  sameScale,
  scaleLockOf,
  scaleSig,
  steppedScaleEnd,
  typedScaleEnd,
  withScaleEnd,
} from './scaleLock';

const C = TemperatureUnit.celsius;
const F = TemperatureUnit.fahrenheit;

describe('scaleLockOf', () => {
  it('reads two finite numbers, the second above the first', () => {
    assert.deepEqual(scaleLockOf({ min: 18, max: 42 }), { min: 18, max: 42 });
    assert.deepEqual(scaleLockOf({ min: -5.5, max: -5.4, more: 1 }), { min: -5.5, max: -5.4 });
  });

  it('reads anything else as no lock', () => {
    assert.equal(scaleLockOf(null), null);
    assert.equal(scaleLockOf(undefined), null);
    assert.equal(scaleLockOf('18,42'), null);
    assert.equal(scaleLockOf({}), null);
    assert.equal(scaleLockOf({ min: 18 }), null);
    assert.equal(scaleLockOf({ min: '18', max: 42 }), null);
    assert.equal(scaleLockOf({ min: 42, max: 18 }), null);
    assert.equal(scaleLockOf({ min: 20, max: 20 }), null);
    assert.equal(scaleLockOf({ min: NaN, max: 20 }), null);
    assert.equal(scaleLockOf({ min: 0, max: Infinity }), null);
  });
});

describe('sameScale / scaleSig', () => {
  it('compares by value, and null only with null', () => {
    assert.equal(sameScale({ min: 1, max: 2 }, { min: 1, max: 2 }), true);
    assert.equal(sameScale({ min: 1, max: 2 }, { min: 1, max: 3 }), false);
    assert.equal(sameScale(null, null), true);
    assert.equal(sameScale(null, undefined), true);
    assert.equal(sameScale(null, { min: 1, max: 2 }), false);
  });

  it('keys a range, and no range as the empty string', () => {
    assert.equal(scaleSig({ min: 18, max: 42.5 }), '18,42.5');
    assert.equal(scaleSig(null), '');
    assert.equal(scaleSig(undefined), '');
  });
});

describe('pinnedScale', () => {
  it('takes the range showing out to whole degrees', () => {
    assert.deepEqual(pinnedScale({ min: 21.37, max: 36.02 }), { min: 21, max: 37 });
    assert.deepEqual(pinnedScale({ min: -3.2, max: -0.5 }), { min: -4, max: 0 });
    assert.deepEqual(pinnedScale({ min: 20, max: 30 }), { min: 20, max: 30 });
  });

  it('gives a frame of one temperature a degree of span', () => {
    assert.deepEqual(pinnedScale({ min: 25, max: 25 }), { min: 25, max: 26 });
    assert.deepEqual(pinnedScale({ min: 25.3, max: 25.3 }), { min: 25, max: 26 });
  });

  it('stays inside the limits', () => {
    assert.deepEqual(pinnedScale({ min: -400, max: 5000 }), { min: SCALE_LOCK_FLOOR_C, max: SCALE_LOCK_CEILING_C });
    const top = pinnedScale({ min: 5000, max: 6000 });
    assert.ok(top.max > top.min && top.max <= SCALE_LOCK_CEILING_C);
  });
});

describe('withScaleEnd', () => {
  const kept = { min: 20, max: 40 };

  it('moves one end and leaves the other', () => {
    assert.deepEqual(withScaleEnd(kept, 'min', 25), { min: 25, max: 40 });
    assert.deepEqual(withScaleEnd(kept, 'max', 31.5), { min: 20, max: 31.5 });
  });

  it('holds an end off the other one', () => {
    assert.deepEqual(withScaleEnd(kept, 'min', 60), { min: 39.9, max: 40 });
    assert.deepEqual(withScaleEnd(kept, 'max', 5), { min: 20, max: 20.1 });
  });

  it('holds an end inside the limits', () => {
    assert.equal(withScaleEnd(kept, 'min', -9999).min, SCALE_LOCK_FLOOR_C);
    assert.equal(withScaleEnd(kept, 'max', 9999).max, SCALE_LOCK_CEILING_C);
  });

  it('hands back the kept range when nothing moves', () => {
    assert.equal(withScaleEnd(kept, 'min', 20), kept);
    assert.equal(withScaleEnd(kept, 'max', NaN), kept);
  });
});

describe('steppedScaleEnd', () => {
  it('steps a whole degree, and first onto a round number', () => {
    assert.equal(steppedScaleEnd(23, C, 1), 24);
    assert.equal(steppedScaleEnd(23, C, -1), 22);
    assert.equal(steppedScaleEnd(23.4, C, 1), 24);
    assert.equal(steppedScaleEnd(23.4, C, -1), 23);
    assert.equal(steppedScaleEnd(-0.5, C, -1), -1);
  });

  it('steps a tenth when fine', () => {
    assert.equal(steppedScaleEnd(23.4, C, 1, true), 23.5);
    assert.equal(steppedScaleEnd(23, C, -1, true), 22.9);
  });

  it('steps in the unit shown', () => {
    // 20 °C is 68 °F: a step up is 69 °F.
    assert.ok(Math.abs(steppedScaleEnd(20, F, 1) - (69 - 32) / 1.8) < 1e-5);
    // …and one that came back from °F is still on its whole degree: 69 °F up is 70 °F, not 69 again.
    const at69 = steppedScaleEnd(20, F, 1);
    assert.ok(Math.abs(steppedScaleEnd(at69, F, 1) - (70 - 32) / 1.8) < 1e-5);
    assert.ok(Math.abs(steppedScaleEnd(at69, F, -1) - 20) < 1e-5);
  });
});

describe('typedScaleEnd', () => {
  it('reads a number in the unit shown', () => {
    assert.equal(typedScaleEnd('25', C), 25);
    assert.equal(typedScaleEnd(' -3.5 ', C), -3.5);
    assert.equal(typedScaleEnd('24,5', C), 24.5);
    assert.equal(typedScaleEnd('.5', C), 0.5);
    assert.equal(typedScaleEnd('30 °C', C), 30);
    assert.equal(typedScaleEnd('30°', C), 30);
    assert.equal(typedScaleEnd('−4', C), -4);
    assert.ok(Math.abs((typedScaleEnd('68', F) as number) - 20) < 1e-5);
    assert.ok(Math.abs((typedScaleEnd('68 °F', F) as number) - 20) < 1e-5);
  });

  it('is null for what is not a number', () => {
    assert.equal(typedScaleEnd('', C), null);
    assert.equal(typedScaleEnd('warm', C), null);
    assert.equal(typedScaleEnd('1e3', C), null);
    assert.equal(typedScaleEnd('12-3', C), null);
    assert.equal(typedScaleEnd('-', C), null);
  });
});
