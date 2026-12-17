import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChartSettings, ExperimentGraphOption as G } from '../types';
import { chartSetupAsRead } from './chartOptions';

const settings = (onPlayer?: G[]): ChartSettings => ({ onPlayer }) as unknown as ChartSettings;

test('a recording that kept the Sensor log opens with T(t) on in its place', () => {
  assert.deepEqual(chartSetupAsRead({ graphsOptions: [G.isotherm, G.sensorLog, G.histogram] }, false), {
    graphsOptions: [G.isotherm, G.time, G.histogram],
  });
});

test('with both on, T(t) is on once and keeps its place', () => {
  assert.deepEqual(chartSetupAsRead({ graphsOptions: [G.time, G.spaceX, G.sensorLog] }, false), {
    graphsOptions: [G.time, G.spaceX],
  });
  assert.deepEqual(chartSetupAsRead({ graphsOptions: [G.sensorLog, G.time] }, false), { graphsOptions: [G.time] });
});

test('a Sensor log laid over the player is T(t) laid over the player', () => {
  const read = chartSetupAsRead(
    { graphsOptions: [G.sensorLog, G.histogram], chartSettings: settings([G.sensorLog, G.histogram]) },
    false,
  );
  assert.deepEqual(read.graphsOptions, [G.time, G.histogram]);
  assert.deepEqual(read.chartSettings?.onPlayer, [G.time, G.histogram]);
});

test('a setup without the Sensor log is left as it is: nothing to change', () => {
  assert.deepEqual(
    chartSetupAsRead({ graphsOptions: [G.time, G.spaceX], chartSettings: settings([G.time]) }, false),
    {},
  );
  assert.deepEqual(chartSetupAsRead({}, false), {});
});

test('a set of photos keeps it: there it is the Readings table', () => {
  assert.deepEqual(
    chartSetupAsRead({ graphsOptions: [G.sensorLog], chartSettings: settings([G.sensorLog]) }, true),
    {},
  );
});
