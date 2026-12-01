import { test } from 'node:test';
import assert from 'node:assert/strict';
import useCommonStore from './common';
import { lineLabel } from '../utils/lineProfile';
import { seriesIndex } from '../utils/constants';
import type { Experiment, Thermometer } from '../types';

const labels = (expId: string) => {
  const s = useCommonStore.getState();
  return (s.experimentMap.get(expId)?.thermometersId ?? []).map(
    (id, i) => s.thermometerMap.get(id)?.name?.trim() || `T${i + 1}`,
  );
};
const lineLabels = (expId: string) =>
  (useCommonStore.getState().experimentMap.get(expId)?.profileLines ?? []).map((l, i) => lineLabel(l, i));
// The series colour each thermometer / line draws in, as the frame and the charts work it out.
const colours = (expId: string) => {
  const s = useCommonStore.getState();
  return (s.experimentMap.get(expId)?.thermometersId ?? []).map((id, i) => seriesIndex(s.thermometerMap.get(id), i));
};
const lineColours = (expId: string) =>
  (useCommonStore.getState().experimentMap.get(expId)?.profileLines ?? []).map((l, i) => seriesIndex(l, i));
const t = (id: string, name?: string) =>
  ({ id, x: 0.5, y: 0.5, value: 0, unit: 'celsius', name }) as unknown as Thermometer;

test('store: thermometers keep their labels and colours', () => {
  const s = useCommonStore.getState();
  s.setExperiment('e', { id: 'e', thermometersId: [], profileLines: [] } as unknown as Experiment);
  ['a', 'b', 'c', 'd'].forEach((id) => useCommonStore.getState().addThermometer('e', t(id)));
  assert.deepEqual(labels('e'), ['T1', 'T2', 'T3', 'T4']);
  useCommonStore.getState().removeThermometer('e', 'b');
  assert.deepEqual(labels('e'), ['T1', 'T3', 'T4']);
  assert.deepEqual(colours('e'), [0, 2, 3]);
  useCommonStore.getState().addThermometer('e', t('x'));
  assert.deepEqual(labels('e'), ['T1', 'T3', 'T4', 'T2']);
  assert.deepEqual(colours('e'), [0, 2, 3, 1]);
  useCommonStore.getState().renameThermometer('e', 'c', 'Hand');
  assert.deepEqual(labels('e'), ['T1', 'Hand', 'T4', 'T2']);
  useCommonStore.getState().renameThermometer('e', 'c', undefined);
  assert.deepEqual(labels('e'), ['T1', 'T3', 'T4', 'T2']);
  useCommonStore.getState().removeFrameItems('e', { thermometers: ['a', 'd'], profileLines: [] });
  assert.deepEqual(labels('e'), ['T3', 'T2']);
  assert.deepEqual(colours('e'), [2, 1]);
});

test('store: thermometers saved without either keep the ones of their place when one is deleted', () => {
  const s = useCommonStore.getState();
  ['p', 'q', 'r', 'w'].forEach((id) => s.setThermometer(id, t(id)));
  s.setExperiment('f', { id: 'f', thermometersId: ['p', 'q', 'r', 'w'], profileLines: [] } as unknown as Experiment);
  assert.deepEqual(labels('f'), ['T1', 'T2', 'T3', 'T4']);
  assert.deepEqual(colours('f'), [0, 1, 2, 3]);
  useCommonStore.getState().removeThermometer('f', 'q');
  assert.deepEqual(labels('f'), ['T1', 'T3', 'T4']);
  assert.deepEqual(colours('f'), [0, 2, 3]);
});

test('store: lines keep their labels and colours', () => {
  const s = useCommonStore.getState();
  s.setExperiment('g', { id: 'g', thermometersId: [], profileLines: [] } as unknown as Experiment);
  for (let i = 0; i < 3; i++)
    useCommonStore.getState().addProfileLine('g', { x1: 0.1, y1: 0.1 * (i + 1), x2: 0.9, y2: 0.1 * (i + 1) });
  assert.deepEqual(lineLabels('g'), ['R1', 'R2', 'R3']);
  const ids = useCommonStore
    .getState()
    .experimentMap.get('g')!
    .profileLines!.map((l) => l.id);
  useCommonStore.getState().removeProfileLine('g', ids[0]);
  assert.deepEqual(lineLabels('g'), ['R2', 'R3']);
  assert.deepEqual(lineColours('g'), [1, 2]);
  useCommonStore.getState().addProfileLine('g', { x1: 0.1, y1: 0.8, x2: 0.9, y2: 0.8 });
  assert.deepEqual(lineLabels('g'), ['R2', 'R3', 'R1']);
  assert.deepEqual(lineColours('g'), [1, 2, 0]);
  useCommonStore.getState().renameProfileLine('g', ids[1], undefined);
  assert.deepEqual(lineLabels('g'), ['R2', 'R3', 'R1']);
});
