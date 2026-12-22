import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import useCommonStore from '../../../stores/common';
import { PRESET_COLORS } from '../../../utils/constants';
import type { Experiment, ProfileLine, Thermometer } from '../../../types';
import type { VirtualSensor } from '../../../measure/core/virtualSensors';
import { unknownLineFields } from '../../../utils/lineProfile';
import { addSensor, sensorsOf } from '../sensors/sensorStore';
import {
  instrumentOf,
  instrumentsOf,
  lineInstrumentKind,
  listInstruments,
  removeInstrument,
  renameInstrument,
} from './instruments';

const thermometer = (id: string, more: Partial<Thermometer> = {}) =>
  ({ id, x: 0.5, y: 0.5, value: 0, unit: 'celsius', ...more }) as unknown as Thermometer;
const line = (id: string, more: Partial<ProfileLine> = {}): ProfileLine => ({
  id,
  x1: 0.2,
  y1: 0.3,
  x2: 0.8,
  y2: 0.3,
  ...more,
});
const sensor = (id: string, kind: VirtualSensor['kind'], more: Partial<VirtualSensor> = {}): VirtualSensor => ({
  id,
  kind,
  x1: 0.3,
  y1: 0.3,
  x2: 0.6,
  y2: 0.6,
  ...more,
});
const arc = { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2, start: 0, sweep: 180 };
const flow = { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1 };
const path = {
  points: [
    { x: 0.1, y: 0.1 },
    { x: 0.5, y: 0.4 },
    { x: 0.9, y: 0.1 },
  ],
};

describe('the three stores as one list', () => {
  const list = listInstruments({
    thermometers: [thermometer('a'), thermometer('b', { name: 'Hand', colorIndex: 5 })],
    profileLines: [line('a'), line('p', { arc }), line('h', { flow, name: 'Flow' }), line('f', { path })],
    sensors: [sensor('s', 'spread'), sensor('d', 'delta', { name: 'Gap', colorIndex: 2 })],
  });

  test('every instrument once, store by store and in each store’s order', () => {
    assert.deepEqual(
      list.map((i) => [i.store, i.id, i.kind]),
      [
        ['thermometers', 'a', 'thermometer'],
        ['thermometers', 'b', 'thermometer'],
        ['profileLines', 'a', 'ruler'],
        ['profileLines', 'p', 'protractor'],
        ['profileLines', 'h', 'heatFlow'],
        ['profileLines', 'f', 'ruler'],
        ['sensors', 's', 'spread'],
        ['sensors', 'd', 'delta'],
      ],
    );
    // Two stores may hold the same id: the key tells them apart.
    assert.equal(new Set(list.map((i) => i.key)).size, list.length);
  });

  test('each carries the label and the color the frame and the charts show it in', () => {
    assert.deepEqual(
      list.map((i) => i.label),
      ['T1', 'Hand', 'R1', 'P2', 'Flow', 'R4', 'S1', 'Gap'],
    );
    assert.deepEqual(
      list.map((i) => PRESET_COLORS.indexOf(i.color)),
      [0, 5, 0, 1, 2, 3, 0, 2],
    );
  });

  test('each says what it is by the one table', () => {
    for (const i of list) {
      assert.equal(i.spec.kind, i.kind);
      assert.equal(i.spec.store, i.store);
      assert.ok(i.label.startsWith(i.spec.labelPrefix) || !!(i.source as { name?: string }).name, i.key);
    }
  });

  test('a line is the instrument its shape makes it', () => {
    assert.equal(lineInstrumentKind(line('x')), 'ruler');
    assert.equal(lineInstrumentKind(line('x', { path })), 'ruler');
    assert.equal(lineInstrumentKind(line('x', { arc })), 'protractor');
    assert.equal(lineInstrumentKind(line('x', { flow })), 'heatFlow');
    // A shape that is not whole reads as none (a document is not validated on the way in).
    assert.equal(lineInstrumentKind(line('x', { arc: { ...arc, rx: 0 } })), 'ruler');
  });
});

describe('what is done to any instrument goes to the store it is kept in', () => {
  const E = 'instruments-test';
  const later = { id: 'u', kind: 'spectrum', x1: 0.1, y1: 0.1, x2: 0.2, y2: 0.2 };
  const open = () => {
    const s = useCommonStore.getState();
    s.setExperiment(E, {
      id: E,
      thermometersId: [],
      profileLines: [line('l1'), line('l2', { arc })],
      sensors: [later, sensor('s1', 'spread', { name: 'S1' }), sensor('s2', 'hotSpot', { name: 'S2' })],
    } as unknown as Experiment);
    ['t1', 't2'].forEach((id) => useCommonStore.getState().addThermometer(E, thermometer(id)));
  };
  const labels = () => instrumentsOf(E).map((i) => i.label);

  test('the open recording’s list', () => {
    open();
    assert.deepEqual(labels(), ['T1', 'T2', 'R1', 'P2', 'S1', 'S2']);
    assert.equal(instrumentOf(E, 'sensors', 's2')?.kind, 'hotSpot');
    assert.equal(instrumentOf(E, 'profileLines', 's2'), undefined);
  });

  test('a name is given, and taken off again', () => {
    open();
    for (const [store, id] of [
      ['thermometers', 't2'],
      ['profileLines', 'l2'],
      ['sensors', 's2'],
    ] as const)
      renameInstrument(E, instrumentOf(E, store, id)!, ' Mug ');
    assert.deepEqual(labels(), ['T1', 'Mug', 'R1', 'Mug', 'S1', 'Mug']);
    for (const [store, id] of [
      ['thermometers', 't2'],
      ['profileLines', 'l2'],
      ['sensors', 's2'],
    ] as const)
      renameInstrument(E, instrumentOf(E, store, id)!, undefined);
    assert.deepEqual(labels(), ['T1', 'T2', 'R1', 'P2', 'S1', 'S2']);
  });

  test('a sensor whose own number is taken goes back to the lowest one free', () => {
    open();
    renameInstrument(E, instrumentOf(E, 'sensors', 's1')!, 'S2');
    renameInstrument(E, instrumentOf(E, 'sensors', 's2')!, 'Mug');
    renameInstrument(E, instrumentOf(E, 'sensors', 's2')!, undefined);
    assert.deepEqual(labels().slice(4), ['S2', 'S1']);
  });

  test('one is taken off, the others as they were', () => {
    open();
    for (const [store, id] of [
      ['thermometers', 't1'],
      ['profileLines', 'l1'],
      ['sensors', 's1'],
    ] as const)
      removeInstrument(E, instrumentOf(E, store, id)!);
    assert.deepEqual(labels(), ['T2', 'P2', 'S2']);
  });

  test('a sensor of a kind this page does not know is not in the list, and stays in the recording', () => {
    open();
    assert.ok(!instrumentsOf(E).some((i) => i.id === 'u'));
    assert.ok(!sensorsOf(E).some((s) => s.id === 'u'));
    removeInstrument(E, instrumentOf(E, 'sensors', 's1')!);
    renameInstrument(E, instrumentOf(E, 'sensors', 's2')!, 'Mug');
    const kept = useCommonStore.getState().experimentMap.get(E)?.sensors as unknown[];
    assert.deepEqual(kept, [sensor('s2', 'hotSpot', { name: 'Mug' }), later]);
    assert.equal(kept[1], later);
  });
});

describe('a line as a document keeps it', () => {
  test('what a later version put on a line is written back as it came', () => {
    const spiral = { turns: 3, pitch: 0.02 };
    const lines = [{ ...line('a', { name: 'R1' }), spiral, note: undefined }, line('b', { arc })] as ProfileLine[];
    // (services/experiments.ts serializeProfileLines spreads these under the fields it rebuilds.)
    assert.deepEqual(unknownLineFields(lines[0]), { spiral });
    assert.equal(unknownLineFields(lines[0]).spiral, spiral);
    // Nothing undefined (a document refuses it), and nothing this page knows of a line.
    assert.deepEqual(unknownLineFields(lines[1]), {});
    assert.deepEqual(unknownLineFields(line('c', { lengthCm: 12, colorIndex: 1, flow, path })), {});
  });
});

describe('the length scale is not one of the numbered sensors', () => {
  const E = 'scale-test';
  const view = { width: 360, height: 480 };
  const open = (sensors: VirtualSensor[] = []) =>
    useCommonStore.getState().setExperiment(E, { id: E, thermometersId: [], sensors } as unknown as Experiment);
  const told = () => sensorsOf(E).map((s) => [s.kind, s.name, s.colorIndex]);

  test('it takes no S-number and no color, and the sensors about it count without it', () => {
    open();
    addSensor(E, 'scale', view);
    addSensor(E, 'isoArea', view);
    addSensor(E, 'hotSpot', view);
    assert.deepEqual(told(), [
      ['scale', undefined, undefined],
      ['isoArea', 'S1', 0],
      ['hotSpot', 'S2', 1],
    ]);
    assert.deepEqual(
      instrumentsOf(E).map((i) => i.label),
      ['', 'S1', 'S2'],
    );
  });

  test('one kept with a number and a color from before shows neither, and gives both up', () => {
    open([sensor('old', 'scale', { name: 'S1', colorIndex: 0 })]);
    addSensor(E, 'isoArea', view);
    assert.deepEqual(told(), [
      ['scale', 'S1', 0],
      ['isoArea', 'S1', 0],
    ]);
    assert.deepEqual(
      instrumentsOf(E).map((i) => i.label),
      ['', 'S1'],
    );
  });
});
