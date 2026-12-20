import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import useCommonStore from '../../../stores/common';
import { ExperimentGraphOption, MeasuringAreaType } from '../../../types';
import type { Experiment, Thermometer } from '../../../types';
import { loggedChannels, primaryChannel, withLogged } from '../../../measure/core/virtualSensors';
import type { VirtualSensor } from '../../../measure/core/virtualSensors';
import { sensorsOf } from '../sensors/sensorStore';
import {
  isThermometerSensor,
  onOwnChart,
  pickThermometerReading,
  placeInStore,
  rowUnderTimeChart,
  showsMore,
  thermometerSensor,
  updateChartSensor,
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

describe('the picks made on it are the thermometer’s to keep', () => {
  test('a reading picked for its label is drawn under the chart too; its temperature picked again leaves that', () => {
    open([thermometer('t1', area)]);
    pickThermometerReading(kept('t1'), 0, 'sd');
    assert.deepEqual([kept('t1').primary, kept('t1').log], ['sd', ['T', 'sd']]);
    pickThermometerReading(kept('t1'), 0, 'max');
    assert.deepEqual([kept('t1').primary, kept('t1').log], ['max', ['T', 'sd', 'max']]);
    pickThermometerReading(kept('t1'), 0, 'T');
    assert.deepEqual([kept('t1').primary, kept('t1').log], [undefined, ['T', 'sd', 'max']]);
    // Nothing it does not read is a pick.
    pickThermometerReading(kept('t1'), 0, 'q');
    assert.deepEqual([kept('t1').primary, kept('t1').log], [undefined, ['T', 'sd', 'max']]);
  });

  test('a reading switched off the chart: back to nothing kept when only its temperature is left', () => {
    open([thermometer('t1', { ...area, log: ['T', 'sd'] })]);
    const view = thermometerSensor(kept('t1'), 0);
    assert.equal(primaryChannel(view)?.key, 'T');
    updateChartSensor(E, withLogged(view, 'sd', false));
    assert.deepEqual([kept('t1').primary, kept('t1').log], [undefined, undefined]);
    assert.equal(showsMore(kept('t1')), false);
    // Its temperature is not the chart's rows' to switch off — nor its rate theirs to switch on: that is
    // the dT/dt chart's, for every thermometer.
    updateChartSensor(E, withLogged(withLogged(view, 'rate', true), 'T', false));
    assert.deepEqual(drawn(thermometerSensor(kept('t1'), 0)), ['T', 'sd']);
    // And it never becomes one of the recording's sensors.
    assert.deepEqual(sensorsOf(E), [tracker]);
  });

  test('a sensor of the recording goes to the recording', () => {
    open([thermometer('t1')]);
    updateChartSensor(E, { ...tracker, name: 'Spot' });
    assert.equal(sensorsOf(E)[0].name, 'Spot');
    assert.equal(kept('t1').log, undefined);
  });
});

describe('how fast it changes is a chart of its own, for every thermometer', () => {
  const charts = () => useCommonStore.getState().experimentMap.get(E)?.graphsOptions ?? [];

  test('picked for the label, it opens the dT/dt chart and is not one of the row’s readings', () => {
    open([thermometer('t1'), thermometer('t2', area)]);
    assert.ok(!charts().includes(ExperimentGraphOption.rate));
    pickThermometerReading(kept('t1'), 0, 'rate');
    assert.deepEqual([kept('t1').primary, kept('t1').log], ['rate', undefined]);
    assert.ok(charts().includes(ExperimentGraphOption.rate));
    // The label shows it; T(t) has no row for it.
    assert.equal(showsMore(kept('t1')), true);
    assert.equal(rowUnderTimeChart(kept('t1'), 0), null);
    // Picked on a second thermometer the chart is on already: nothing is turned off or doubled.
    pickThermometerReading(kept('t2'), 1, 'rate');
    assert.deepEqual(
      charts().filter((o) => o === ExperimentGraphOption.rate),
      [ExperimentGraphOption.rate],
    );
    // Turned off by the user, it stays off when the label goes back to the temperature.
    useCommonStore.getState().toggleGraphOption(E, ExperimentGraphOption.rate);
    pickThermometerReading(kept('t1'), 0, 'T');
    assert.ok(!charts().includes(ExperimentGraphOption.rate));
  });

  test('a full grid is left as it is', () => {
    open([thermometer('t1')]);
    const G = ExperimentGraphOption;
    const full = [G.time, G.spaceX, G.spaceY, G.histogram];
    useCommonStore
      .getState()
      .setExperiment(E, { ...useCommonStore.getState().experimentMap.get(E)!, graphsOptions: full });
    pickThermometerReading(kept('t1'), 0, 'rate');
    assert.equal(kept('t1').primary, 'rate');
    assert.deepEqual(charts(), full);
  });

  test('a list kept before 2026-12-20 that draws the rate under T(t) draws it there no more', () => {
    // At a point there is nothing else for a row to show.
    assert.equal(rowUnderTimeChart(thermometer('a', { primary: 'rate', log: ['T', 'rate'] }), 0), null);
    // Over an area the row is of what is left.
    const row = rowUnderTimeChart(thermometer('b', { ...area, log: ['T', 'sd', 'rate'] }), 1);
    assert.deepEqual(row && drawn(row), ['T', 'sd']);
    assert.ok(onOwnChart(row!, { key: 'rate' }) && !onOwnChart(row!, { key: 'sd' }));
    // A sensor's own rate of something (a front's speed) stays in the sensor's row.
    assert.ok(!onOwnChart(tracker, { key: 'rate' }));
    // …and the next pick made in the row writes the list without it.
    open([thermometer('t1', { ...area, log: ['T', 'sd', 'rate'] })]);
    updateChartSensor(E, withLogged(rowUnderTimeChart(kept('t1'), 0)!, 'max', true));
    assert.deepEqual(kept('t1').log, ['T', 'sd', 'max']);
  });
});

describe('a chart’s rows: the thermometers that show more, then the sensors', () => {
  test('a sensor’s place is its place in its own store', () => {
    const rows = [thermometerSensor(thermometer('a', { log: ['T', 'rate'] }), 3), tracker, { ...tracker, id: 's2' }];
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
