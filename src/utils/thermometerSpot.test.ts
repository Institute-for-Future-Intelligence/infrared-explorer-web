import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { MeasuringAreaType, type Thermometer } from '../types';
import {
  spotOfThermometer,
  thermometerOfSpot,
  thermometersOfRetiredSensors,
  withoutRetiredSensors,
} from './thermometerSpot';

const near = (a: number | undefined, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-12, `${a} ≈ ${b}`);

describe('a thermometer’s place and area, as the shared arithmetic sees them', () => {
  test('there and back', () => {
    const point = { x: 0.4, y: 0.6 };
    assert.equal(spotOfThermometer(point).area, 'point');
    assert.deepEqual(thermometerOfSpot(spotOfThermometer(point)), point);
    const over = {
      x: 0.5,
      y: 0.5,
      measuringAreaType: MeasuringAreaType.Ellipse,
      measuringAreaWidth: 0.2,
      measuringAreaHeight: 0.3,
    };
    assert.deepEqual(spotOfThermometer(over), { x: 0.5, y: 0.5, area: 'ellipse', width: 0.2, height: 0.3 });
    assert.deepEqual(thermometerOfSpot(spotOfThermometer(over)), over);
    // An area with no size written is the usual one.
    assert.equal(spotOfThermometer({ x: 0, y: 0, measuringAreaType: MeasuringAreaType.Rectangle }).width, 0.15);
  });
});

describe('the thermometers a list’s rate and area sensors are', () => {
  const rate = { id: 'r', kind: 'rate', name: 'S1', colorIndex: 0, x1: 0.4, y1: 0.6, x2: 0.4, y2: 0.6 };
  const region = { id: 'g', kind: 'area', name: 'Plate', colorIndex: 5, x1: 0.2, y1: 0.25, x2: 0.6, y2: 0.75 };
  const tracker = { id: 'k', kind: 'hotSpot', x1: 0.4, y1: 0.4, x2: 0.6, y2: 0.6 };
  const later = { id: 'u', kind: 'spectrum', x1: 0.1, y1: 0.1, x2: 0.2, y2: 0.2 };
  const list = [rate, tracker, later, region];
  const there = [
    { id: 't1', name: 'T1', colorIndex: 0 },
    { id: 't2', name: 'T3', colorIndex: 1 },
  ];

  test('each where it stood, showing what it showed', () => {
    const made = thermometersOfRetiredSensors(list, there);
    assert.deepEqual(
      made.map((t) => t.id),
      ['r', 'g'],
    );
    const [point, over] = made;
    assert.deepEqual([point.x, point.y, point.measuringAreaType], [0.4, 0.6, undefined]);
    // A rate sensor showed its rate: so does the thermometer, with its temperature on the chart as ever.
    assert.deepEqual([point.primary, point.log], ['rate', ['T', 'rate']]);
    near(over.x, 0.4);
    near(over.y, 0.5);
    near(over.measuringAreaWidth, 0.4);
    near(over.measuringAreaHeight, 0.5);
    assert.equal(over.measuringAreaType, MeasuringAreaType.Rectangle);
    // An area sensor showed its mean — the thermometer's temperature: nothing more to keep.
    assert.equal('primary' in over, false);
    assert.equal('log' in over, false);
  });

  test('a name it was given is kept; a bare number is the next T-number; a color stays unless one has it', () => {
    const [point, over] = thermometersOfRetiredSensors(list, there);
    // ("S1" was its number among the sensors; T1 and T3 are taken.)
    assert.equal(point.name, 'T2');
    assert.equal(over.name, 'Plate');
    // (Color 0 is T1's: the next free one. Color 5 is nobody's.)
    assert.equal(point.colorIndex, 2);
    assert.equal(over.colorIndex, 5);
    // Thermometers saved without a name or a color show by their place: those are taken too.
    const [beside] = thermometersOfRetiredSensors([rate], [{ id: 'a' }, { id: 'b' }] as Thermometer[]);
    assert.equal(beside.name, 'T3');
    assert.equal(beside.colorIndex, 2);
  });

  test('one that is a thermometer already is not made again', () => {
    const made = thermometersOfRetiredSensors(list, [...there, { id: 'r', name: 'T2', colorIndex: 2 }]);
    assert.deepEqual(
      made.map((t) => t.id),
      ['g'],
    );
    assert.deepEqual(thermometersOfRetiredSensors([tracker, later], there), []);
    assert.deepEqual(thermometersOfRetiredSensors(undefined, there), []);
  });

  test('the list goes on without them, and with everything else as it came', () => {
    const left = withoutRetiredSensors(list);
    assert.deepEqual(left, [tracker, later]);
    assert.equal(left[1], later);
    assert.equal(withoutRetiredSensors(undefined), undefined);
  });
});
