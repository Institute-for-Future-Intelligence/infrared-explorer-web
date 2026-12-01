import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SensorIdentity, newThermometerIdentity, settleThermometers } from './sensorIdentity';
import { seriesColor, seriesIndex } from './constants';

type S = SensorIdentity & { id?: string };
const names = (list: S[]) => list.map((t) => t.name);
const colours = (list: S[]) => list.map((t) => t.colorIndex);

test('sensors without a label or a colour take the ones of their place', () => {
  const list = settleThermometers<S>([{}, { name: null }, { name: ' ', colorIndex: null }]);
  assert.deepEqual(names(list), ['T1', 'T2', 'T3']);
  assert.deepEqual(colours(list), [0, 1, 2]);
});

test('a list with nothing missing comes back as it is', () => {
  const list: S[] = [
    { name: 'T1', colorIndex: 0 },
    { name: 'Hand', colorIndex: 3 },
  ];
  assert.equal(settleThermometers(list), list);
});

test('deleting one changes neither the labels nor the colours of the rest', () => {
  const four = settleThermometers<S>([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]);
  const three = settleThermometers(four.filter((t) => t.id !== 'b'));
  assert.deepEqual(names(three), ['T1', 'T3', 'T4']);
  assert.deepEqual(colours(three), [0, 2, 3]);
  // …and the colour a thermometer shows is its own, wherever it now stands in the list.
  assert.equal(seriesColor(three[1], 1), seriesColor(four[2], 2));
});

test('a place another sensor already carries is not given twice', () => {
  // The two-T3 recording: one kept "T3" as its name, and the unnamed one after it now stands third.
  assert.deepEqual(names(settleThermometers<S>([{}, { name: 'T3' }, {}])), ['T1', 'T3', 'T2']);
  // A clash takes a free number, never the place of a later unnamed one.
  assert.deepEqual(names(settleThermometers<S>([{}, { name: 'T1' }, {}])), ['T2', 'T1', 'T3']);
  assert.deepEqual(names(settleThermometers<S>([{ name: 't2' }, {}, {}])), ['t2', 'T1', 'T3']);
  // Colours the same way.
  assert.deepEqual(colours(settleThermometers<S>([{ colorIndex: 2 }, {}, {}])), [2, 1, 0]);
});

test('a name the user gave is left alone while the colour is filled in', () => {
  const list = settleThermometers<S>([{ name: 'Hand' }, { name: 'T1', colorIndex: 0 }]);
  assert.deepEqual(names(list), ['Hand', 'T1']);
  assert.deepEqual(colours(list), [1, 0]);
});

test('a new thermometer takes the lowest free number and the lowest free colour', () => {
  assert.deepEqual(newThermometerIdentity([]), { name: 'T1', colorIndex: 0 });
  assert.deepEqual(
    newThermometerIdentity([
      { name: 'T1', colorIndex: 0 },
      { name: 'T3', colorIndex: 2 },
      { name: 'T4', colorIndex: 3 },
    ]),
    { name: 'T2', colorIndex: 1 },
  );
  assert.deepEqual(
    newThermometerIdentity([
      { name: 'T1', colorIndex: 1 },
      { name: 'Hand', colorIndex: 0 },
    ]),
    { name: 'T2', colorIndex: 2 },
  );
});

test('a sensor saved without a colour draws in the colour of its place', () => {
  assert.equal(seriesIndex({}, 4), 4);
  assert.equal(seriesIndex({ colorIndex: null }, 4), 4);
  assert.equal(seriesIndex(undefined, 4), 4);
  assert.equal(seriesIndex({ colorIndex: 1 }, 4), 1);
  assert.equal(seriesIndex({ colorIndex: -1 }, 4), 4);
});
