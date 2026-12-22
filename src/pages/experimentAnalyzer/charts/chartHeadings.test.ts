import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ExperimentGraphOption as G, TemperatureUnit } from '../../../types';
import type { VirtualSensor } from '../../../measure/core/virtualSensors';
import { readingCharts } from '../../../utils/readingCharts';
import { chartHeading, chartName } from './chartNames';
import { rowAtTime } from './chartHover';
import { readingHeading } from './readingHeading';

// What stands over a chart (chartNames.ts, readingHeading.ts), and the row a chart against time draws its
// hover line at when the pointer is on another (chartHover.ts).

const C = TemperatureUnit.celsius;
const F = TemperatureUnit.fahrenheit;

describe('a chart that is a graph option', () => {
  test('is headed with its chip’s symbol and what it is', () => {
    assert.deepEqual(chartHeading(G.time), { label: 'T(t)', title: 'Temperature over time' });
    assert.equal(chartHeading(G.time)?.label, chartName(G.time).label);
    assert.deepEqual(chartHeading(G.rate), { label: 'dT/dt', title: 'Rate of temperature change' });
  });

  test('one that goes by a word is headed with its title alone', () => {
    assert.deepEqual(chartHeading(G.colorTemp), { title: 'Color against temperature' });
    assert.deepEqual(chartHeading(G.hueTemp), { title: 'Hue against temperature' });
  });

  test('every chart drawn in the grid has one, but the Readings table', () => {
    const drawn = [
      G.time,
      G.rate,
      G.spaceX,
      G.spaceY,
      G.lineProfile,
      G.angleProfile,
      G.radialProfile,
      G.histogram,
      G.colorTemp,
      G.hueTemp,
    ];
    for (const option of drawn) assert.ok(chartHeading(option)?.title, `option ${option}`);
    assert.equal(chartHeading(G.sensorLog), null);
    // (An overlay on the frame is no chart.)
    assert.equal(chartHeading(G.isotherm), null);
  });
});

describe('a reading’s chart', () => {
  const box = { x1: 0.3, y1: 0.3, x2: 0.7, y2: 0.7 };
  const iso = (id: string, threshold: number | undefined, below = true) =>
    ({ id, kind: 'isoArea', ...box, threshold, below, log: ['frac'] }) as VirtualSensor;
  const front = (id: string, threshold: number) =>
    ({ id, kind: 'front', x1: 0.2, y1: 0.5, x2: 0.8, y2: 0.5, threshold, log: ['pos'] }) as VirtualSensor;
  const chartsOf = (sensors: VirtualSensor[]) => readingCharts({ thermometers: [], profileLines: [], sensors }, false);
  const headings = (sensors: VirtualSensor[], unit = C) =>
    Object.fromEntries(chartsOf(sensors).map((chart) => [chart.label, readingHeading(chart, unit).title]));

  test('is headed with its reading’s symbol and name', () => {
    const tracker = { id: 'h', kind: 'hotSpot', ...box, log: ['T'] } as VirtualSensor;
    for (const chart of chartsOf([tracker]))
      assert.deepEqual(readingHeading(chart, C), { label: chart.label, title: chart.name });
  });

  test('an isotherm’s area says the temperature it is past', () => {
    assert.match(headings([iso('a', 5)]).A, /colder than 5 °C$/);
    assert.match(headings([iso('a', 40, false)]).A, /hotter than 40 °C$/);
    assert.match(headings([iso('a', 5)], F).A, /colder than 41 °F$/);
    // Two set alike are one temperature still.
    assert.match(headings([iso('a', 5), iso('b', 5)]).A, /colder than 5 °C$/);
  });

  test('sensors set to different temperatures share the reading’s own name', () => {
    const [chart] = chartsOf([iso('a', 5), iso('b', 8)]);
    assert.equal(readingHeading(chart, C).title, chart.name);
    const [mixed] = chartsOf([iso('a', 5), iso('b', 5, false)]);
    assert.equal(readingHeading(mixed, C).title, mixed.name);
    const [unset] = chartsOf([iso('a', undefined)]);
    assert.equal(readingHeading(unset, C).title, unset.name);
  });

  test('a front’s place and speed say the temperature of the front', () => {
    const said = headings([front('f', 12)]);
    assert.equal(said.x, 'Position of the 12 °C front from A');
    assert.equal(said.v, 'Speed of the 12 °C front');
  });

  test('the names the temperature is written into are the core’s own', () => {
    // readingHeading puts the temperature in place of these words: a name that loses them loses it too.
    for (const chart of chartsOf([iso('a', 5)])) assert.match(chart.name, /past the temperature/);
    for (const chart of chartsOf([front('f', 12)])) assert.match(chart.name, /the front/);
  });
});

describe('the row at the instant pointed at on another chart', () => {
  const rows = [0, 10, 20, 30].map((time) => ({ time }));

  test('the row at that time', () => {
    assert.equal(rowAtTime(rows, 20), rows[2]);
  });

  test('the nearest, where the charts do not sample alike', () => {
    assert.equal(rowAtTime(rows, 14), rows[1]);
    assert.equal(rowAtTime(rows, 16), rows[2]);
    assert.equal(rowAtTime(rows, 500), rows[3]);
  });

  test('none while the pointer is on no chart, and none of a chart with no rows', () => {
    assert.equal(rowAtTime(rows, null), null);
    assert.equal(rowAtTime([], 10), null);
    assert.equal(rowAtTime(null, 10), null);
  });
});
