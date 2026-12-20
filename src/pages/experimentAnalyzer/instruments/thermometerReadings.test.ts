import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import useCommonStore from '../../../stores/common';
import { ExperimentGraphOption, MeasuringAreaType } from '../../../types';
import type { Experiment, Thermometer } from '../../../types';
import { loggedChannels } from '../../../measure/core/virtualSensors';
import type { VirtualSensor } from '../../../measure/core/virtualSensors';
import { sensorsOf } from '../sensors/sensorStore';
import {
  distributionText,
  isThermometerSensor,
  moreOnTimeChart,
  pickOf,
  pickThermometerReading,
  placeInStore,
  rangeText,
  showInHistogram,
  showsMore,
  thermometerSensor,
} from './thermometerReadings';

const E = 'thermometer-readings-test';
const thermometer = (id: string, more: Partial<Thermometer> = {}) =>
  ({ id, x: 0.4, y: 0.6, value: 0, unit: 'celsius', ...more }) as unknown as Thermometer;
const area = {
  measuringAreaType: MeasuringAreaType.Rectangle,
  measuringAreaWidth: 0.2,
  measuringAreaHeight: 0.3,
};
const tracker: VirtualSensor = { id: 's1', kind: 'hotSpot', x1: 0.3, y1: 0.2, x2: 0.7, y2: 0.6 };

const open = (thermometers: Thermometer[]) => {
  useCommonStore
    .getState()
    .setExperiment(E, { id: E, thermometersId: [], profileLines: [], sensors: [tracker] } as unknown as Experiment);
  thermometers.forEach((t) => useCommonStore.getState().addThermometer(E, t));
};
const kept = (id: string) => useCommonStore.getState().thermometerMap.get(id)!;
const drawn = (s: VirtualSensor) => loggedChannels(s).map((c) => c.key);

describe('a thermometer as a sensor', () => {
  test('under its own label and in its own color', () => {
    const named = thermometerSensor(thermometer('a', { name: 'Hand', colorIndex: 5 }), 2);
    assert.deepEqual([named.id, named.kind, named.name, named.colorIndex], ['a', 'thermometer', 'Hand', 5]);
    // One saved without either shows by its place.
    const bare = thermometerSensor(thermometer('b'), 2);
    assert.deepEqual([bare.name, bare.colorIndex], ['T3', 2]);
    assert.ok(isThermometerSensor(named) && !isThermometerSensor(tracker));
  });

  test('one that shows its temperature alone shows no more', () => {
    assert.equal(showsMore(thermometer('a')), false);
    assert.equal(showsMore(thermometer('a', area)), false);
    assert.equal(showsMore(thermometer('a', { log: ['T', 'rate'] })), true);
    assert.equal(showsMore(thermometer('a', { ...area, primary: 'sd' })), true);
    // (An area's reading picked on one that has no area any more.)
    assert.equal(showsMore(thermometer('a', { primary: 'sd' })), false);
  });
});

describe('a thermometer’s Reading: five entries, and what T(t) draws with each', () => {
  const picks = (id = 't1') => [kept(id).primary, kept(id).log];

  test('an entry is kept as the reading its first number is', () => {
    assert.deepEqual([undefined, 'T', 'sd', 'max', 'min', 'rate', 'median', 'spread', 'nonsense'].map(pickOf), [
      'T',
      'T',
      'sd',
      'max',
      'max',
      'rate',
      'median',
      'median',
      'T',
    ]);
  });

  test('its coldest and hottest are drawn while the label shows them, its median while it shows its distribution', () => {
    open([thermometer('t1', area)]);
    pickThermometerReading(kept('t1'), 0, 'max');
    assert.deepEqual(picks(), ['max', ['T', 'max', 'min']]);
    // (Picked by its other half: the same entry.)
    pickThermometerReading(kept('t1'), 0, 'min');
    assert.deepEqual(picks(), ['max', ['T', 'max', 'min']]);
    pickThermometerReading(kept('t1'), 0, 'median');
    assert.deepEqual(picks(), ['median', ['T', 'median']]);
    pickThermometerReading(kept('t1'), 0, 'spread');
    assert.deepEqual(picks(), ['median', ['T', 'median']]);
    // σ and dT/dt are on the label alone: each is a chart of its own, and T(t) draws the temperature.
    pickThermometerReading(kept('t1'), 0, 'sd');
    assert.deepEqual(picks(), ['sd', undefined]);
    pickThermometerReading(kept('t1'), 0, 'rate');
    assert.deepEqual(picks(), ['rate', undefined]);
    assert.equal(showsMore(kept('t1')), true);
    // Its temperature again: a thermometer as it always was, with nothing kept.
    pickThermometerReading(kept('t1'), 0, 'max');
    pickThermometerReading(kept('t1'), 0, 'T');
    assert.deepEqual(picks(), [undefined, undefined]);
    assert.equal(showsMore(kept('t1')), false);
    // Nothing it does not read is a pick, and it never becomes one of the recording's sensors.
    pickThermometerReading(kept('t1'), 0, 'q');
    assert.deepEqual(picks(), [undefined, undefined]);
    assert.deepEqual(sensorsOf(E), [tracker]);
  });

  test('at a point there is its temperature and how fast it changes, and no more', () => {
    open([thermometer('t1')]);
    for (const key of ['sd', 'max', 'median']) {
      pickThermometerReading(kept('t1'), 0, key);
      assert.deepEqual(picks(), [undefined, undefined], key);
    }
    pickThermometerReading(kept('t1'), 0, 'rate');
    assert.deepEqual(picks(), ['rate', undefined]);
  });

  test('dT/dt on the label opens no chart', () => {
    open([thermometer('t1')]);
    const charts = () => useCommonStore.getState().experimentMap.get(E)?.graphsOptions ?? [];
    const before = charts();
    pickThermometerReading(kept('t1'), 0, 'rate', E);
    assert.deepEqual(charts(), before);
    assert.ok(!charts().includes(ExperimentGraphOption.rate));
  });
});

describe('a thermometer’s distribution is N(T)’s to draw', () => {
  const G = ExperimentGraphOption;
  const exp = () => useCommonStore.getState().experimentMap.get(E)!;

  test('picked for the label, N(T) is set to its area and opened', () => {
    open([thermometer('t1'), thermometer('t2', area)]);
    useCommonStore.getState().setExperiment(E, { ...exp(), graphsOptions: [G.time] });
    pickThermometerReading(kept('t2'), 1, 'median', E);
    assert.equal(exp().chartSettings?.histogram?.source, 't2');
    assert.deepEqual(exp().graphsOptions, [G.time, G.histogram]);
    // Picked again, or on a chart already open: nothing doubled.
    pickThermometerReading(kept('t2'), 1, 'median', E);
    assert.deepEqual(exp().graphsOptions, [G.time, G.histogram]);
    // Without the recording it is on (a caller that has none) the pick is still kept.
    open([thermometer('t3', area)]);
    pickThermometerReading(kept('t3'), 0, 'median');
    assert.deepEqual([kept('t3').primary, exp().chartSettings?.histogram?.source], ['median', undefined]);
  });

  test('a grid that is full of charts with something to draw is left as it is; the source is still set', () => {
    open([thermometer('t1', area)]);
    const full = [G.time, G.spaceX, G.spaceY, G.rate];
    useCommonStore.getState().setExperiment(E, { ...exp(), graphsOptions: full });
    showInHistogram(E, 't1');
    assert.deepEqual(exp().graphsOptions, full);
    assert.equal(exp().chartSettings?.histogram?.source, 't1');
  });
});

describe('what T(t) draws of a thermometer beside its temperature', () => {
  test('nothing of one that shows its temperature, σ or dT/dt', () => {
    assert.equal(moreOnTimeChart(thermometer('a'), 0), null);
    assert.equal(moreOnTimeChart(thermometer('a', area), 0), null);
    assert.equal(moreOnTimeChart(thermometer('a', { ...area, primary: 'sd' }), 0), null);
    assert.equal(moreOnTimeChart(thermometer('a', { primary: 'rate' }), 0), null);
  });

  test('its coldest and hottest, or its median', () => {
    const range = moreOnTimeChart(thermometer('a', { ...area, primary: 'max', log: ['T', 'max', 'min'] }), 0);
    assert.deepEqual(range && drawn(range), ['T', 'max', 'min']);
    const spread = moreOnTimeChart(thermometer('a', { ...area, primary: 'median', log: ['T', 'median'] }), 0);
    assert.deepEqual(spread && drawn(spread), ['T', 'median']);
  });

  test('a list kept before 2026-12-20 that names σ or the rate is read without them, and written back without', () => {
    // At a point there is nothing else to draw.
    assert.equal(moreOnTimeChart(thermometer('a', { primary: 'rate', log: ['T', 'rate'] }), 0), null);
    assert.equal(moreOnTimeChart(thermometer('b', { ...area, log: ['T', 'sd', 'rate'] }), 1), null);
    const row = moreOnTimeChart(thermometer('b', { ...area, log: ['T', 'sd', 'max', 'rate'] }), 1);
    assert.deepEqual(row && drawn(row), ['T', 'max']);
    // The next pick made on it writes the list as it is read now.
    open([thermometer('t1', { ...area, log: ['T', 'sd', 'rate'] })]);
    pickThermometerReading(kept('t1'), 0, 'sd');
    assert.deepEqual([kept('t1').primary, kept('t1').log], ['sd', undefined]);
  });
});

describe('as its label writes them', () => {
  const NO_SCALE = { cmPerPx: null };
  const over = thermometerSensor(thermometer('a', area), 0);
  const values = { T: 18, min: 14.84, max: 20.79, median: 17.42, spread: 4.93 };

  test('its coldest and hottest as one range, the unit once', () => {
    assert.equal(rangeText(over, values, NO_SCALE, false), '14.8–20.8 °C');
    assert.equal(rangeText(over, values, NO_SCALE, true), '58.7–69.4 °F');
    // (At a point it reads neither.)
    assert.equal(rangeText(thermometerSensor(thermometer('p'), 0), values, NO_SCALE, false), '—');
  });

  test('its distribution: the median, and the range of the middle 90%', () => {
    assert.equal(distributionText(over, values, NO_SCALE, false), 'T₅₀ 17.4 · ΔT₉₀ 4.9 °C');
    assert.equal(distributionText(over, values, NO_SCALE, false, false), '17.4 · 4.9 °C');
    // A range is a difference: Fahrenheit scales it and does not move it.
    assert.equal(distributionText(over, values, NO_SCALE, true), 'T₅₀ 63.4 · ΔT₉₀ 8.9 °F');
    assert.equal(distributionText(thermometerSensor(thermometer('p'), 0), values, NO_SCALE, false), '—');
  });
});

describe('a chart’s sensors: the thermometers it draws more of, then the recording’s', () => {
  test('a sensor’s place is its place in its own store', () => {
    const rows = [
      thermometerSensor(thermometer('a', { ...area, log: ['T', 'max', 'min'] }), 3),
      tracker,
      { ...tracker, id: 's2' },
    ];
    assert.deepEqual(
      rows.map((_, i) => placeInStore(rows, i)),
      [0, 0, 1],
    );
    assert.deepEqual(
      [tracker, { ...tracker, id: 's2' }].map((_, i, list) => placeInStore(list, i)),
      [0, 1],
    );
  });
});
