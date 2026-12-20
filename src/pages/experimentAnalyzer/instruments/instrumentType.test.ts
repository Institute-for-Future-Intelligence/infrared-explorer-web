import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import useCommonStore, { analyzerSnapshotSig, buildAnalyzerSnapshot } from '../../../stores/common';
import { MeasuringAreaType } from '../../../types';
import type { Experiment, Thermometer } from '../../../types';
import type { VirtualSensor } from '../../../measure/core/virtualSensors';
import { MAX_PROFILE_LINES, flowOf } from '../../../utils/lineProfile';
import { MAX_SENSORS, sensorsOf } from '../sensors/sensorStore';
import { instrumentOf, instrumentsOf } from './instruments';
import { instrumentTypes, spotOfThermometer, turnInto } from './instrumentType';

const E = 'instrument-type-test';
const thermometer = (id: string, more: Partial<Thermometer> = {}) =>
  ({ id, x: 0.4, y: 0.6, value: 0, unit: 'celsius', ...more }) as unknown as Thermometer;
const sensor = (id: string, kind: VirtualSensor['kind'], more: Partial<VirtualSensor> = {}): VirtualSensor => ({
  id,
  kind,
  x1: 0.3,
  y1: 0.2,
  x2: 0.7,
  y2: 0.6,
  ...more,
});
const later = { id: 'u', kind: 'spectrum', x1: 0.1, y1: 0.1, x2: 0.2, y2: 0.2 };
const area = {
  measuringAreaType: MeasuringAreaType.Ellipse,
  measuringAreaWidth: 0.2,
  measuringAreaHeight: 0.3,
};

const add = (t: Thermometer) => {
  useCommonStore.getState().addThermometer(E, t);
  return t.id;
};
const open = (thermometers: Thermometer[], sensors: unknown[] = []) => {
  const s = useCommonStore.getState();
  s.setExperiment(E, { id: E, thermometersId: [], profileLines: [], sensors } as unknown as Experiment);
  thermometers.forEach((t) => useCommonStore.getState().addThermometer(E, t));
};
const labels = () => instrumentsOf(E).map((i) => `${i.label}:${i.kind}`);
const lines = () => useCommonStore.getState().experimentMap.get(E)?.profileLines ?? [];
// What reads a region, as a Type menu lists it: the thermometer, the heat flow arrow, the sensors to pick.
const REGION = ['thermometer', 'heatFlow', 'isoArea', 'hotSpot', 'calorimeter', 'loss'];
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} ≈ ${b}`);

describe('what an instrument’s Type lists', () => {
  test('a thermometer: none at a point; over an area, whatever reads a region', () => {
    open([thermometer('p'), thermometer('a', area)]);
    // (Fewer than two: no Type. How fast it changes is a reading of its own, not another instrument.)
    assert.deepEqual(instrumentTypes(instrumentOf(E, 'thermometers', 'p')!), ['thermometer']);
    // (No distribution sensor among them: how an area's temperatures are spread is the thermometer's to read.)
    assert.deepEqual(instrumentTypes(instrumentOf(E, 'thermometers', 'a')!), REGION);
    assert.equal(spotOfThermometer(thermometer('d', { measuringAreaType: MeasuringAreaType.Rectangle })).width, 0.15);
  });

  test('a sensor: the kinds of its group that are kinds to pick, and its own whatever it is', () => {
    open(
      [],
      [
        sensor('a', 'loss'),
        sensor('s', 'spread'),
        sensor('g', 'gradient'),
        sensor('n', 'front'),
        sensor('e', 'edge'),
        sensor('d', 'delta'),
        sensor('f', 'flux'),
      ],
    );
    const types = (id: string) => instrumentTypes(instrumentOf(E, 'sensors', id)!);
    assert.deepEqual(types('a'), REGION);
    // A sensor of a kind no longer offered is still named in its own list.
    assert.deepEqual(types('s'), ['thermometer', 'heatFlow', 'spread', 'isoArea', 'hotSpot', 'calorimeter', 'loss']);
    assert.deepEqual(types('g'), ['gradient', 'front', 'width']);
    // An edge sensor is a front sensor's second way: neither lists the other (its menu's Locate By does).
    assert.deepEqual(types('n'), ['front', 'width']);
    assert.deepEqual(types('e'), ['edge', 'width']);
    assert.deepEqual(types('d'), ['delta', 'emissivity']);
    assert.deepEqual(types('f'), []);
  });

  test('a heat flow arrow: whatever reads a region; a ruler and a protractor have none', () => {
    open([]);
    const s = useCommonStore.getState();
    s.addProfileLine(E, { x1: 0.1, y1: 0.1, x2: 0.4, y2: 0.1 });
    turnInto(E, instrumentOf(E, 'thermometers', add(thermometer('t', area)))!, 'heatFlow');
    const [ruler, arrow] = lines();
    assert.deepEqual(instrumentTypes(instrumentOf(E, 'profileLines', ruler.id)!), []);
    assert.deepEqual(instrumentTypes(instrumentOf(E, 'profileLines', arrow.id)!), REGION);
  });
});

describe('turning an instrument into another of its types', () => {
  test('a thermometer over an area becomes a region’s sensor where it stood, under the next S-number', () => {
    open([thermometer('t1'), thermometer('t2', area)], [later, sensor('s1', 'spread', { name: 'S1' })]);
    const turned = turnInto(E, instrumentOf(E, 'thermometers', 't2')!, 'hotSpot');
    assert.equal(turned?.store, 'sensors');
    assert.equal(turned?.moved, true);
    assert.deepEqual(labels(), ['T1:thermometer', 'S1:spread', 'S2:hotSpot']);
    const made = sensorsOf(E)[1];
    assert.deepEqual([made.id, made.ellipse, made.colorIndex], [turned?.id, true, 1]);
    const state = useCommonStore.getState();
    assert.deepEqual(state.experimentMap.get(E)?.thermometersId, ['t1']);
    assert.ok(!state.thermometerMap.has('t2'));
    // It is the one selected now, and what a later version put in the list is still there.
    assert.deepEqual(state.frameSelection.sensors, [made.id]);
    assert.deepEqual(state.frameSelection.thermometers, []);
    assert.ok((state.experimentMap.get(E)?.sensors as unknown[]).includes(later));
  });

  test('…and back: a thermometer over that region, under the next T-number, in its color', () => {
    open([thermometer('t1')], [sensor('r', 'hotSpot', { name: 'S1', colorIndex: 4 })]);
    const turned = turnInto(E, instrumentOf(E, 'sensors', 'r')!, 'thermometer');
    assert.equal(turned?.store, 'thermometers');
    assert.deepEqual(labels(), ['T1:thermometer', 'T2:thermometer']);
    const t = useCommonStore.getState().thermometerMap.get(turned!.id)!;
    near(t.x, 0.5);
    near(t.y, 0.4);
    assert.deepEqual([t.measuringAreaType, t.colorIndex], [MeasuringAreaType.Rectangle, 4]);
    assert.deepEqual(sensorsOf(E), []);
    assert.deepEqual(useCommonStore.getState().frameSelection.thermometers, [turned!.id]);
  });

  test('a thermometer over an area and a region’s sensor: the same outline either way', () => {
    open([thermometer('t1', { ...area, name: 'Mug', colorIndex: 3 })]);
    const there = turnInto(E, instrumentOf(E, 'thermometers', 't1')!, 'loss')!;
    // (A name it was given is kept; only a bare number changes its letter.)
    assert.deepEqual(labels(), ['Mug:loss']);
    const made = sensorsOf(E)[0];
    near(made.x1, 0.3);
    near(made.y1, 0.45);
    near(made.x2, 0.5);
    near(made.y2, 0.75);
    assert.deepEqual([made.ellipse, made.colorIndex], [true, 3]);
    // Another type of its group now: still the sensor, in place.
    const same = turnInto(E, instrumentOf(E, 'sensors', there.id)!, 'hotSpot')!;
    assert.deepEqual([same.id, same.moved], [there.id, false]);
    const back = turnInto(E, instrumentOf(E, 'sensors', there.id)!, 'thermometer')!;
    assert.deepEqual(labels(), ['Mug:thermometer']);
    const t = useCommonStore.getState().thermometerMap.get(back.id)!;
    near(t.x, 0.4);
    near(t.y, 0.6);
    near(t.measuringAreaWidth!, 0.2);
    near(t.measuringAreaHeight!, 0.3);
    assert.deepEqual([t.measuringAreaType, t.colorIndex], [MeasuringAreaType.Ellipse, 3]);
  });

  test('a front sensor is turned into an edge sensor in place, though Type lists neither for the other', () => {
    open([], [sensor('n', 'front', { name: 'Front', threshold: 30 })]);
    const turned = turnInto(E, instrumentOf(E, 'sensors', 'n')!, 'edge')!;
    assert.deepEqual([turned.store, turned.id, turned.moved], ['sensors', 'n', false]);
    assert.deepEqual([sensorsOf(E)[0].kind, sensorsOf(E)[0].name, sensorsOf(E)[0].threshold], ['edge', 'Front', 30]);
    assert.equal(turnInto(E, instrumentOf(E, 'sensors', 'n')!, 'front')?.moved, false);
    assert.equal(sensorsOf(E)[0].kind, 'front');
  });

  test('a thermometer over an area becomes a heat flow arrow over the same outline, and back', () => {
    open([thermometer('t1'), thermometer('t2', { ...area, name: 'Plate', colorIndex: 5 })]);
    const there = turnInto(E, instrumentOf(E, 'thermometers', 't2')!, 'heatFlow')!;
    assert.deepEqual([there.store, there.moved], ['profileLines', true]);
    assert.deepEqual(labels(), ['T1:thermometer', 'Plate:heatFlow']);
    const arrow = lines()[0];
    const flow = flowOf(arrow)!;
    near(flow.cx, 0.4);
    near(flow.cy, 0.6);
    near(flow.rx, 0.1);
    near(flow.ry, 0.15);
    assert.deepEqual([flow.kind === 'rect', arrow.colorIndex, arrow.id], [false, 5, there.id]);
    const state = useCommonStore.getState();
    assert.deepEqual(state.experimentMap.get(E)?.thermometersId, ['t1']);
    assert.deepEqual(state.frameSelection.profileLines, [arrow.id]);
    const back = turnInto(E, instrumentOf(E, 'profileLines', arrow.id)!, 'thermometer')!;
    assert.deepEqual(labels(), ['T1:thermometer', 'Plate:thermometer']);
    assert.deepEqual(lines(), []);
    const t = useCommonStore.getState().thermometerMap.get(back.id)!;
    near(t.x, 0.4);
    near(t.y, 0.6);
    near(t.measuringAreaWidth!, 0.2);
    near(t.measuringAreaHeight!, 0.3);
    assert.deepEqual([t.measuringAreaType, t.colorIndex], [MeasuringAreaType.Ellipse, 5]);
  });

  test('a region’s sensor becomes an arrow under the next H-number, and the arrow a sensor', () => {
    open([], [sensor('r', 'loss', { name: 'S1', colorIndex: 2 })]);
    const there = turnInto(E, instrumentOf(E, 'sensors', 'r')!, 'heatFlow')!;
    assert.deepEqual(labels(), ['H1:heatFlow']);
    assert.deepEqual(sensorsOf(E), []);
    const flow = flowOf(lines()[0])!;
    assert.deepEqual([flow.kind, lines()[0].colorIndex], ['rect', 2]);
    near(flow.cx, 0.5);
    near(flow.cy, 0.4);
    const back = turnInto(E, instrumentOf(E, 'profileLines', there.id)!, 'isoArea')!;
    assert.deepEqual([back.store, back.moved], ['sensors', true]);
    assert.deepEqual(labels(), ['S1:isoArea']);
    const made = sensorsOf(E)[0];
    near(made.x1, 0.3);
    near(made.y1, 0.2);
    near(made.x2, 0.7);
    near(made.y2, 0.6);
    assert.deepEqual([made.ellipse, made.colorIndex], [undefined, 2]);
    assert.deepEqual(lines(), []);
    // An arrow is not turned into a kind no longer offered, nor a ruler into anything.
    const again = turnInto(E, instrumentOf(E, 'sensors', made.id)!, 'heatFlow')!;
    assert.equal(turnInto(E, instrumentOf(E, 'profileLines', again.id)!, 'spread'), null);
    assert.equal(lines().length, 1);
  });

  test('a picture that is full of lines keeps the thermometer', () => {
    open([thermometer('t1', area)]);
    for (let i = 0; i < MAX_PROFILE_LINES; i++)
      useCommonStore.getState().addProfileLine(E, { x1: 0.1, y1: 0.1 + 0.05 * i, x2: 0.4, y2: 0.1 + 0.05 * i });
    assert.equal(lines().length, MAX_PROFILE_LINES);
    assert.equal(turnInto(E, instrumentOf(E, 'thermometers', 't1')!, 'heatFlow'), null);
    assert.deepEqual(useCommonStore.getState().experimentMap.get(E)?.thermometersId, ['t1']);
    assert.equal(lines().length, MAX_PROFILE_LINES);
  });

  test('nothing is done for a kind that is not one of its types, or the kind it is', () => {
    open([thermometer('t1')], [sensor('g', 'gradient')]);
    const before = analyzerSnapshotSig(buildAnalyzerSnapshot(useCommonStore.getState(), E));
    assert.equal(turnInto(E, instrumentOf(E, 'thermometers', 't1')!, 'spread'), null);
    assert.equal(turnInto(E, instrumentOf(E, 'sensors', 'g')!, 'thermometer'), null);
    assert.equal(turnInto(E, instrumentOf(E, 'thermometers', 't1')!, 'thermometer')?.moved, false);
    assert.equal(analyzerSnapshotSig(buildAnalyzerSnapshot(useCommonStore.getState(), E)), before);
  });

  test('a picture that is full of sensors keeps the thermometer', () => {
    open(
      [thermometer('t1', area)],
      Array.from({ length: MAX_SENSORS }, (_, i) => sensor(`s${i}`, 'spread')),
    );
    assert.equal(turnInto(E, instrumentOf(E, 'thermometers', 't1')!, 'hotSpot'), null);
    assert.deepEqual(useCommonStore.getState().experimentMap.get(E)?.thermometersId, ['t1']);
    assert.equal(sensorsOf(E).length, MAX_SENSORS);
  });

  test('one step of the history takes a turn into an arrow back whole', () => {
    open([thermometer('t1'), thermometer('t2', area)]);
    const state = () => useCommonStore.getState();
    const snapshot = () => buildAnalyzerSnapshot(state(), E);
    state().initAnalyzerHistory(E, snapshot());
    const before = analyzerSnapshotSig(snapshot());
    turnInto(E, instrumentOf(E, 'thermometers', 't2')!, 'heatFlow');
    state().commitAnalyzerHistory(snapshot());
    assert.deepEqual(labels(), ['T1:thermometer', 'H1:heatFlow']);
    state().undoAnalyzer();
    assert.equal(analyzerSnapshotSig(snapshot()), before);
    assert.deepEqual(labels(), ['T1:thermometer', 'T2:thermometer']);
    state().redoAnalyzer();
    assert.deepEqual(labels(), ['T1:thermometer', 'H1:heatFlow']);
  });

  test('one step of the history takes the turn back whole', () => {
    open([thermometer('t1'), thermometer('t2', area)], [sensor('s1', 'spread', { name: 'S1' })]);
    const state = () => useCommonStore.getState();
    const snapshot = () => buildAnalyzerSnapshot(state(), E);
    state().initAnalyzerHistory(E, snapshot());
    const before = analyzerSnapshotSig(snapshot());
    turnInto(E, instrumentOf(E, 'thermometers', 't2')!, 'hotSpot');
    state().commitAnalyzerHistory(snapshot());
    assert.deepEqual(labels(), ['T1:thermometer', 'S1:spread', 'S2:hotSpot']);
    state().undoAnalyzer();
    assert.equal(analyzerSnapshotSig(snapshot()), before);
    assert.deepEqual(labels(), ['T1:thermometer', 'T2:thermometer', 'S1:spread']);
    state().redoAnalyzer();
    assert.deepEqual(labels(), ['T1:thermometer', 'S1:spread', 'S2:hotSpot']);
  });
});
