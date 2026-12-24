import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { formatRate, formatReading, isPerTime, rateUnitText, shownPer } from './rateUnit';

// The time unit a reading counted per time is written per (rateUnit.ts): a thermometer's dT/dt and a
// sensor's speed, by the second, the minute or the hour. The core reads per second; the number is
// multiplied where it is written.

const NO_SCALE = { cmPerPx: null };
const SCALE = { cmPerPx: 0.24 };
const RATE = { quantity: 'rate', signed: true } as const;
const SPEED = { quantity: 'speed', signed: true } as const;

describe('which readings go by the time unit', () => {
  test('a rate of temperature and a speed, and no other', () => {
    assert.equal(isPerTime('rate'), true);
    assert.equal(isPerTime('speed'), true);
    for (const q of ['temp', 'dtemp', 'len', 'grad', 'area', 'flux', 'power', 'energy'] as const)
      assert.equal(isPerTime(q), false, q);
  });
});

describe('a rate written per the picked unit', () => {
  test('per second is the core’s own writing', () => {
    assert.equal(formatRate(RATE, -0.0021, NO_SCALE, false, 's'), '-0.002 °C/s');
    assert.equal(formatRate(SPEED, 0.01, SCALE, false, 's'), '+0.002 cm/s');
  });

  test('a thermometer’s dT/dt per minute and per hour', () => {
    assert.equal(formatRate(RATE, -0.002, NO_SCALE, false, 'min'), '-0.120 °C/min');
    assert.equal(formatRate(RATE, 0.002, NO_SCALE, true, 'h'), '+13.0 °F/h');
  });

  test('a speed, in the picture’s length unit: melting ice’s edge is 0.14 cm a minute', () => {
    // 0.01 px/s at 0.24 cm to the pixel is 0.0024 cm/s.
    assert.equal(formatRate(SPEED, 0.01, SCALE, false, 'min'), '+0.144 cm/min');
    assert.equal(formatRate(SPEED, 0.01, SCALE, false, 'h'), '+8.64 cm/h');
    assert.equal(formatRate(SPEED, -0.01, NO_SCALE, false, 'min'), '-0.600 px/min');
  });

  test('a speed that is not signed takes no plus', () => {
    assert.equal(formatRate({ quantity: 'speed' }, 0.01, SCALE, false, 'min'), '0.144 cm/min');
  });

  test('no reading is a dash in any unit', () => {
    assert.equal(formatRate(SPEED, NaN, SCALE, false, 'min'), '—');
  });
});

describe('any reading written out', () => {
  test('one counted per time goes by the unit; a length does not', () => {
    assert.equal(formatReading(SPEED, 0.01, SCALE, false, 'min'), '+0.144 cm/min');
    assert.equal(formatReading({ quantity: 'len' }, 10, SCALE, false, 'min'), '2.40 cm');
    assert.equal(formatReading({ quantity: 'dtemp', signed: true }, 3.21, SCALE, false, 'h'), '+3.2 °C');
  });
});

describe('a chart’s axis', () => {
  test('a speed’s unit and factor follow the time unit', () => {
    assert.deepEqual(shownPer('speed', SCALE, false, 's'), { unit: 'cm/s', factor: 1 });
    assert.deepEqual(shownPer('speed', SCALE, false, 'min'), { unit: 'cm/min', factor: 60 });
    assert.deepEqual(shownPer('speed', NO_SCALE, false, 'h'), { unit: 'px/h', factor: 3600 });
    assert.deepEqual(shownPer('rate', NO_SCALE, true, 'min'), { unit: '°F/min', factor: 60 });
  });

  test('every other quantity is as it was', () => {
    assert.deepEqual(shownPer('len', SCALE, false, 'h'), { unit: 'cm', factor: 1 });
    assert.deepEqual(shownPer('grad', SCALE, false, 'min'), { unit: '°C/cm', factor: 1 });
    assert.equal(rateUnitText('W/m²', 'min'), 'W/m²');
  });
});
