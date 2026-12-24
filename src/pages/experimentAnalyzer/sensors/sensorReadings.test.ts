import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { TemperatureUnit } from '../../../types';
import { SENSOR_KINDS, type VirtualSensor } from '../../../measure/core/virtualSensors';
import { labelReading, noClock, setTemperature, shownTemperature } from './sensorReadings';

// What a sensor's label says of the temperature it is set to (sensorReadings.ts): an isotherm's area and a
// front's place are readings of one temperature, and say which.

const NO_SCALE = { cmPerPx: null };
const C = TemperatureUnit.celsius;
const F = TemperatureUnit.fahrenheit;
const sensor = (over: Partial<VirtualSensor>) =>
  ({ id: 's', x1: 0.2, y1: 0.2, x2: 0.6, y2: 0.6, ...over }) as VirtualSensor;

describe('the temperature a sensor is set to', () => {
  test('an isotherm area sensor counts what is colder, or hotter', () => {
    assert.deepEqual(setTemperature(sensor({ kind: 'isoArea', threshold: 5, below: true })), {
      celsius: 5,
      side: '<',
    });
    assert.deepEqual(setTemperature(sensor({ kind: 'isoArea', threshold: 40 })), { celsius: 40, side: '>' });
  });

  test('a front sensor finds where the picture is at it', () => {
    assert.deepEqual(setTemperature(sensor({ kind: 'front', threshold: 25 })), { celsius: 25, side: '=' });
  });

  test('none before it is set, and none of any other kind', () => {
    assert.equal(setTemperature(sensor({ kind: 'isoArea' })), null);
    for (const kind of SENSOR_KINDS)
      if (kind !== 'isoArea' && kind !== 'front')
        assert.equal(setTemperature(sensor({ kind, threshold: 25 })), null, kind);
  });

  test('written in the page’s unit, as the settings write it', () => {
    assert.equal(shownTemperature(5, C), '5 °C');
    assert.equal(shownTemperature(12.5, C), '12.5 °C');
    assert.equal(shownTemperature(5, F), '41 °F');
  });
});

describe('a recording has a clock before its sampled frames are loaded', () => {
  const run = (frames: number) => ({
    arrayBuffer: new Array(frames).fill(new ArrayBuffer(0)),
    step: 1,
    secondPerFrame: 1,
  });

  test('a set of photos has none', () => {
    assert.equal(noClock(true, null), true);
    assert.equal(noClock(true, run(9)), true);
  });

  test('a recording has one, loaded or not', () => {
    assert.equal(noClock(false, run(9)), false);
    // The player has not been asked for the run yet: a menu still offers dT/dt, which is what asks.
    assert.equal(noClock(false, null), false);
    assert.equal(noClock(undefined, undefined), false);
  });

  test('a recording too short to take a rate from has none', () => {
    assert.equal(noClock(false, run(2)), true);
    assert.equal(noClock(false, run(3)), false);
  });
});

describe('the label says it', () => {
  test('an isotherm’s area, after the reading', () => {
    const iso = sensor({ kind: 'isoArea', threshold: 5, below: true });
    assert.equal(labelReading(iso, { frac: 25 }, NO_SCALE, C), 'A 25.0 % (T < 5 °C)');
    assert.equal(labelReading(iso, { frac: 25 }, NO_SCALE, F), 'A 25.0 % (T < 41 °F)');
    assert.match(labelReading({ ...iso, below: false }, { frac: 25 }, NO_SCALE, C), / \(T > 5 °C\)$/);
  });

  test('a front’s place', () => {
    const front = sensor({ kind: 'front', threshold: 25 });
    assert.match(labelReading(front, { pos: 40 }, NO_SCALE, C), /^x .* \(T = 25 °C\)$/);
  });

  test('a front’s speed, by the recording’s time unit', () => {
    const front = sensor({ kind: 'front', threshold: 5, primary: 'speed' });
    const scale = { cmPerPx: 0.24 };
    assert.equal(labelReading(front, { pos: 40, speed: 0.01 }, scale, C), 'v +0.002 cm/s (T = 5 °C)');
    assert.equal(labelReading(front, { pos: 40, speed: 0.01 }, scale, C, 'min'), 'v +0.144 cm/min (T = 5 °C)');
    // (Its place is no rate: the unit leaves it alone.)
    assert.equal(
      labelReading({ ...front, primary: 'pos' }, { pos: 40, speed: 0.01 }, scale, C, 'min'),
      'x 9.60 cm (T = 5 °C)',
    );
  });

  test('a sensor set to none says its reading alone', () => {
    const tracker = sensor({ kind: 'hotSpot' });
    assert.doesNotMatch(labelReading(tracker, { T: 30 }, NO_SCALE, C), /\(/);
    // (A length scale's label is its length.)
    assert.equal(labelReading(sensor({ kind: 'scale', lengthCm: 10 }), {}, NO_SCALE, C), '10 cm');
  });
});
