import assert from 'node:assert/strict';
import { test } from 'node:test';
import useCommonStore, { gridChartCount, withChartOpened } from './common';
import { ExperimentGraphOption as G, MeasuringAreaType } from '../types';
import type { Experiment, Thermometer } from '../types';
import { addSensor } from '../pages/experimentAnalyzer/sensors/sensorStore';

// The chart an instrument is put down for opens with the first instrument it draws (utils/chartsToDraw.ts),
// through the stores' own adds.

const E = 'charts-brought-test';
const view = { width: 600, height: 450 };
const open = (more: Partial<Experiment> = {}) =>
  useCommonStore
    .getState()
    .setExperiment(E, { id: E, thermometersId: [], profileLines: [], sensors: [], ...more } as unknown as Experiment);
const charts = () => useCommonStore.getState().experimentMap.get(E)?.graphsOptions ?? [];
const exp = () => useCommonStore.getState().experimentMap.get(E)!;
const readings = () => exp().chartSettings?.readings ?? [];
const count = () => gridChartCount(useCommonStore.getState(), E);
const addRuler = () => useCommonStore.getState().addProfileLine(E);
let n = 0;
// (Over an area, so that it has a σ and a ΔT₉₀ to chart.)
const addThermometer = () =>
  useCommonStore.getState().addThermometer(E, {
    id: `grid-t${++n}`,
    x: 0.5,
    y: 0.5,
    value: 0,
    unit: 'celsius',
    measuringAreaType: MeasuringAreaType.Rectangle,
    measuringAreaWidth: 0.2,
    measuringAreaHeight: 0.2,
  } as unknown as Thermometer);
const SIGMA = 'σ|dtemp';
const SPREAD = 'ΔT₉₀|dtemp';
const SLOPE = 'dT/dx|grad';

test('the first thermoruler opens T(r); one added after it was turned off leaves it off', () => {
  open();
  addRuler();
  assert.deepEqual(charts(), [G.lineProfile]);
  useCommonStore.getState().toggleGraphOption(E, G.lineProfile);
  addRuler();
  assert.deepEqual(charts(), []);
});

test('a chart that is on is not entered twice, and the other charts stay as they were', () => {
  open({ graphsOptions: [G.isotherm, G.lineProfile, G.time] });
  addRuler();
  assert.deepEqual(charts(), [G.isotherm, G.lineProfile, G.time]);
});

test('the first sensor of a line opens T(r), the first ring T(θ); a sensor with no chart opens none', () => {
  open();
  assert.ok(addSensor(E, 'delta', view));
  assert.ok(addSensor(E, 'spread', view));
  assert.deepEqual(charts(), []);
  assert.ok(addSensor(E, 'edge', view));
  assert.deepEqual(charts(), [G.lineProfile]);
  assert.ok(addSensor(E, 'ring', view));
  assert.deepEqual(charts(), [G.lineProfile, G.angleProfile]);
  // T(r) has the edge sensor to draw already: a thermoruler after it brings nothing, on or off.
  useCommonStore.getState().toggleGraphOption(E, G.lineProfile);
  addRuler();
  assert.ok(addSensor(E, 'gradient', view));
  assert.deepEqual(charts(), [G.angleProfile]);
});

test('with the grid full the chart is not opened — a chart laid over the player takes no place in it', () => {
  // (With a thermometer on the frame all four have something to draw.)
  const full = [G.time, G.spaceX, G.spaceY, G.histogram];
  open({ graphsOptions: full });
  addThermometer();
  assert.equal(count(), 4);
  addRuler();
  assert.deepEqual(charts(), full);
  assert.equal(exp().profileLines?.length, 1);

  open({ graphsOptions: full, chartSettings: { onPlayer: [G.histogram] } } as unknown as Partial<Experiment>);
  addThermometer();
  assert.equal(count(), 3);
  addRuler();
  assert.deepEqual(charts(), [...full, G.lineProfile]);
});

test('withChartOpened leaves the experiment itself where there is nothing to open', () => {
  const none = new Map<string, Thermometer>();
  const one = { id: E, graphsOptions: [G.lineProfile] } as unknown as Experiment;
  assert.equal(withChartOpened(one, null, none), one);
  assert.equal(withChartOpened(one, G.lineProfile, none), one);
  assert.deepEqual(withChartOpened(one, G.angleProfile, none).graphsOptions, [G.lineProfile, G.angleProfile]);
});

// ---- What the grid holds: the charts that are on AND have something to draw ----

test('a chart that is on with nothing to draw takes no place in the grid', () => {
  open({ graphsOptions: [G.time, G.spaceX, G.spaceY, G.histogram] });
  // No thermometer: T(x) and T(y) are idle.
  assert.equal(count(), 2);
  addThermometer();
  assert.equal(count(), 4);
  // The on-image overlays never count.
  open({ graphsOptions: [G.isotherm, G.time, G.scaleBar] });
  assert.equal(count(), 1);
});

test('a chart turned on while idle ones would overfill the grid takes the place of the last of them', () => {
  const full = [G.time, G.spaceX, G.spaceY, G.histogram];
  open({ graphsOptions: full });
  // Two shown, two idle: a fifth chart on drops the idle one turned on last, and no more than it must.
  addRuler();
  assert.deepEqual(charts(), [G.time, G.spaceX, G.histogram, G.lineProfile]);
  assert.equal(count(), 3);
  useCommonStore.getState().toggleGraphOption(E, G.radialProfile);
  assert.deepEqual(charts(), [G.time, G.histogram, G.lineProfile, G.radialProfile]);
  // So that the idle ones coming back never overfill it: all that are on are four at most.
  addThermometer();
  assert.ok(count() <= 4);
  // A grid full of charts that are shown refuses a further one.
  open({ graphsOptions: full });
  addThermometer();
  useCommonStore.getState().toggleGraphOption(E, G.rate);
  assert.deepEqual(charts(), full);
});

test('a reading’s chart is on by its key, takes a place in the grid, and is turned off by the same chip', () => {
  open({ graphsOptions: [G.time] });
  addThermometer();
  const toggle = (key: string) => useCommonStore.getState().toggleReadingChart(E, key);
  toggle(SIGMA);
  assert.deepEqual(readings(), [SIGMA]);
  assert.equal(count(), 2);
  toggle(SPREAD);
  assert.deepEqual(readings(), [SIGMA, SPREAD]);
  assert.equal(count(), 3);
  toggle(SIGMA);
  assert.deepEqual(readings(), [SPREAD]);
  // The other planes of the chart settings are there, and untouched by it.
  assert.ok(exp().chartSettings?.line && exp().chartSettings?.scatter);
  // A maximized chart goes back to the grid when a chip is pressed.
  useCommonStore.getState().setMaximizedReading(SPREAD);
  assert.equal(useCommonStore.getState().maximizedReading, SPREAD);
  toggle(SIGMA);
  assert.equal(useCommonStore.getState().maximizedReading, null);
});

test('the grid’s cap holds for the readings’ charts too, and an idle one gives its place up first', () => {
  open({ graphsOptions: [G.time, G.spaceX, G.histogram] });
  addThermometer();
  const state = () => useCommonStore.getState();
  state().toggleReadingChart(E, SIGMA);
  assert.equal(count(), 4);
  // Full of charts that are shown: neither a reading's chart nor a graph option is added.
  state().toggleReadingChart(E, SPREAD);
  assert.deepEqual(readings(), [SIGMA]);
  state().toggleGraphOption(E, G.spaceY);
  assert.deepEqual(charts(), [G.time, G.spaceX, G.histogram]);

  // A chart of a reading nobody takes any more (the ruler is gone) is idle: on, with no place.
  open({ graphsOptions: [G.time, G.spaceX, G.histogram], chartSettings: { readings: [SLOPE] } } as never);
  addThermometer();
  assert.equal(count(), 3);
  state().toggleReadingChart(E, SIGMA);
  // Three shown + one idle + the new one would be five: the idle reading goes.
  assert.deepEqual(readings(), [SIGMA]);
  assert.equal(count(), 4);
});

test('which kinds a reading’s chart draws, and the time dT/dt is written by, are kept with the charts’ settings', () => {
  open();
  const state = () => useCommonStore.getState();
  state().toggleReadingChartKind(E, 'ΔT|dtemp', 'ring');
  state().toggleReadingChartKind(E, 'ΔT|dtemp', 'delta');
  assert.deepEqual(exp().chartSettings?.readingsHidden, [
    { chart: 'ΔT|dtemp', kind: 'ring' },
    { chart: 'ΔT|dtemp', kind: 'delta' },
  ]);
  state().toggleReadingChartKind(E, 'ΔT|dtemp', 'ring');
  assert.deepEqual(exp().chartSettings?.readingsHidden, [{ chart: 'ΔT|dtemp', kind: 'delta' }]);

  assert.equal(exp().chartSettings?.ratePer, undefined);
  state().setRatePer(E, 'min');
  assert.equal(exp().chartSettings?.ratePer, 'min');
  // The default again is written as itself, and the same pick twice changes nothing.
  const before = exp();
  state().setRatePer(E, 'min');
  assert.equal(exp(), before);
  state().setRatePer(E, 's');
  assert.equal(exp().chartSettings?.ratePer, 's');
});
