import assert from 'node:assert/strict';
import { test } from 'node:test';
import useCommonStore, { withChartOpened } from './common';
import { ExperimentGraphOption as G } from '../types';
import type { Experiment } from '../types';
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
const addRuler = () => useCommonStore.getState().addProfileLine(E);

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
  const full = [G.time, G.spaceX, G.spaceY, G.histogram];
  open({ graphsOptions: full });
  addRuler();
  assert.deepEqual(charts(), full);
  assert.equal(useCommonStore.getState().experimentMap.get(E)?.profileLines?.length, 1);

  open({ graphsOptions: full, chartSettings: { onPlayer: [G.histogram] } } as unknown as Partial<Experiment>);
  addRuler();
  assert.deepEqual(charts(), [...full, G.lineProfile]);
});

test('withChartOpened leaves the experiment itself where there is nothing to open', () => {
  const exp = { id: E, graphsOptions: [G.lineProfile] } as unknown as Experiment;
  assert.equal(withChartOpened(exp, null), exp);
  assert.equal(withChartOpened(exp, G.lineProfile), exp);
  assert.deepEqual(withChartOpened(exp, G.angleProfile).graphsOptions, [G.lineProfile, G.angleProfile]);
});
