import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  INSTRUMENT_GROUPS,
  INSTRUMENT_KINDS,
  INSTRUMENT_SPECS,
  firstReadingNeedsClock,
  isInstrumentKind,
  needsClock,
  usesLengthScale,
} from './core/instruments';
import {
  MAX_PROBES,
  REGION_KINDS,
  SENSOR_KINDS,
  SENSOR_SPECS,
  SensorFrame,
  VirtualSensor,
  asSensorType,
  cleanSensor,
  cleanSensors,
  isRegionKind,
  loggedChannels,
  readSensor,
  sensorTypeName,
  sensorTypes,
  sensorsToKeep,
  unknownSensors,
} from './core/virtualSensors';

describe('the list of instruments', () => {
  test('twenty: the four basic ones and every sensor, each once', () => {
    assert.equal(INSTRUMENT_KINDS.length, 20);
    assert.equal(new Set(INSTRUMENT_KINDS).size, 20);
    for (const kind of ['thermometer', 'ruler', 'protractor', 'heatFlow', ...SENSOR_KINDS])
      assert.ok(isInstrumentKind(kind) && INSTRUMENT_KINDS.includes(kind), kind);
    assert.ok(!isInstrumentKind('spiral'));
    for (const kind of INSTRUMENT_KINDS) assert.equal(INSTRUMENT_SPECS[kind].kind, kind);
  });

  test('a sensor’s row says what its own catalog says of it', () => {
    for (const kind of SENSOR_KINDS) {
      const row = INSTRUMENT_SPECS[kind];
      const spec = SENSOR_SPECS[kind];
      assert.equal(row.name, spec.name);
      assert.equal(row.typeName, spec.typeName);
      assert.equal(row.channels, spec.channels);
      assert.equal(row.store, 'sensors');
      assert.equal(row.labelPrefix, 'S');
    }
  });

  test('each is kept where it always was, under its own letter', () => {
    const kept = (kind: keyof typeof INSTRUMENT_SPECS) => [
      INSTRUMENT_SPECS[kind].store,
      INSTRUMENT_SPECS[kind].labelPrefix,
    ];
    assert.deepEqual(kept('thermometer'), ['thermometers', 'T']);
    assert.deepEqual(kept('ruler'), ['profileLines', 'R']);
    assert.deepEqual(kept('protractor'), ['profileLines', 'P']);
    assert.deepEqual(kept('heatFlow'), ['profileLines', 'H']);
  });

  test('a shape of a spot or of a path, and the forms that go with it', () => {
    const spot = ['point', 'rect', 'ellipse'];
    const path = ['segment', 'polyline', 'arc', 'ring'];
    for (const kind of INSTRUMENT_KINDS) {
      const { shapeClass, forms } = INSTRUMENT_SPECS[kind];
      assert.ok(forms.length > 0, kind);
      for (const form of forms) assert.ok((shapeClass === 'spot' ? spot : path).includes(form), `${kind} ${form}`);
    }
    // What the sensors' own catalog says of a kind's geometry agrees.
    for (const kind of SENSOR_KINDS) {
      const { geometry, probes } = SENSOR_SPECS[kind];
      const row = INSTRUMENT_SPECS[kind];
      if (geometry === 'line') assert.deepEqual(row.forms, ['segment'], kind);
      if (geometry === 'box') assert.deepEqual(row.forms, ['rect', 'ellipse'], kind);
      if (geometry === 'point') assert.deepEqual(row.forms, ['point'], kind);
      if (geometry === 'pair') assert.ok(row.probes && row.probes.min === 2, kind);
      assert.equal(row.probes?.max, probes ? MAX_PROBES : geometry === 'pair' ? 2 : undefined, kind);
    }
  });

  test('a catalog sorts them by what is put on the picture, the basic ones first', () => {
    assert.deepEqual(
      INSTRUMENT_GROUPS.map((g) => g.group),
      ['points', 'lines', 'areas'],
    );
    const of = (group: string) => INSTRUMENT_KINDS.filter((k) => INSTRUMENT_SPECS[k].group === group);
    assert.deepEqual(of('points'), ['thermometer', 'delta', 'rate', 'emissivity']);
    assert.deepEqual(of('lines'), ['ruler', 'protractor', 'ring', 'gradient', 'front', 'edge', 'width', 'scale']);
    assert.deepEqual(of('areas'), ['heatFlow', 'flux', 'area', 'spread', 'isoArea', 'hotSpot', 'calorimeter', 'loss']);
    // In the list, each group's kinds are together and in that order.
    assert.deepEqual(INSTRUMENT_KINDS, [...of('points'), ...of('lines'), ...of('areas')]);
  });

  test('which need a recording’s clock, and which a length scale', () => {
    assert.ok(!INSTRUMENT_KINDS.some(needsClock), 'every kind reads something from one picture');
    assert.deepEqual(INSTRUMENT_KINDS.filter(firstReadingNeedsClock), ['rate', 'calorimeter']);
    assert.deepEqual(INSTRUMENT_KINDS.filter(usesLengthScale), ['gradient', 'flux', 'isoArea', 'loss']);
  });
});

// A frame that warms from 20 °C at the left edge to 40 °C at the right.
const W = 100;
const H = 80;
const temps = new Float32Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) temps[y * W + x] = 20 + (20 * (x + 0.5)) / W;
const frame: SensorFrame = { temps, width: W, height: H };

const area: VirtualSensor = {
  id: 'a',
  kind: 'area',
  name: 'Plate',
  colorIndex: 3,
  x1: 0.2,
  y1: 0.25,
  x2: 0.6,
  y2: 0.75,
  ellipse: true,
  log: ['mean', 'sd'],
};

describe('a region sensor and its types', () => {
  test('its types are the kinds that read a box', () => {
    assert.deepEqual(
      REGION_KINDS,
      SENSOR_KINDS.filter((k) => SENSOR_SPECS[k].geometry === 'box'),
    );
    for (const kind of ['area', 'calorimeter', 'loss', 'isoArea', 'hotSpot', 'spread'] as const) {
      assert.ok(REGION_KINDS.includes(kind), kind);
      assert.deepEqual(sensorTypes(kind), REGION_KINDS, kind);
    }
    for (const kind of ['flux', 'ring', 'delta', 'rate', 'scale'] as const) assert.ok(!isRegionKind(kind), kind);
    for (const kind of ['flux', 'ring', 'rate', 'scale'] as const) assert.deepEqual(sensorTypes(kind), [], kind);
  });

  test('a type is named by its kind, and no two alike', () => {
    assert.equal(sensorTypeName('area'), 'Area');
    assert.equal(sensorTypeName('isoArea'), 'Isotherm Area');
    assert.equal(sensorTypeName('loss'), 'Heat Loss');
    assert.equal(sensorTypeName('hotSpot'), 'Hot-spot Tracker');
    assert.equal(new Set(SENSOR_KINDS.map(sensorTypeName)).size, SENSOR_KINDS.length);
    // (What the website's own regionTypes.ts made of a kind's name until the name was written down.)
    const trimmed = (name: string) =>
      name
        .replace(/ sensor$/i, '')
        .replace(/(^|\s)(\S)/g, (_m, space: string, letter: string) => space + letter.toUpperCase());
    for (const kind of SENSOR_KINDS) assert.equal(sensorTypeName(kind), trimmed(SENSOR_SPECS[kind].name), kind);
  });

  test('another type is the same region under the same name, logging the new type’s first reading', () => {
    const loss = asSensorType(area, 'loss', frame);
    assert.equal(loss.kind, 'loss');
    for (const key of ['id', 'name', 'colorIndex', 'x1', 'y1', 'x2', 'y2', 'ellipse'] as const)
      assert.equal(loss[key], area[key], key);
    assert.ok(!('log' in loss));
    assert.deepEqual(
      loggedChannels(loss).map((c) => c.key),
      ['q'],
    );
    // What it reads is what a heat loss sensor put there reads.
    const { id: _id, ...placed } = loss;
    assert.deepEqual(readSensor(loss, frame).values, readSensor({ id: 'b', ...placed }, frame).values);
    // Nothing in it a document refuses.
    assert.deepEqual(cleanSensor(loss), loss);
    assert.equal(area.kind, 'area');
    assert.deepEqual(area.log, ['mean', 'sd']);
  });

  test('a reading logged under one type is not carried to a type where its key means something else', () => {
    const loss: VirtualSensor = { ...area, kind: 'loss', log: ['P', 'T'] };
    const calorimeter = asSensorType(loss, 'calorimeter', frame);
    assert.deepEqual(
      loggedChannels(calorimeter).map((c) => c.key),
      ['Q'],
    );
  });

  test('what it was set up with is kept, so it is there when it is that type again', () => {
    const calorimeter: VirtualSensor = { ...area, kind: 'calorimeter', massG: 250, specificHeat: 0.9 };
    const back = asSensorType(asSensorType(calorimeter, 'spread', frame), 'calorimeter', frame);
    assert.equal(back.massG, 250);
    assert.equal(back.specificHeat, 0.9);
  });

  test('a type that counts past a temperature starts halfway through what is under it, once', () => {
    const iso = asSensorType(area, 'isoArea', frame);
    assert.ok(iso.threshold != null && iso.threshold > 24 && iso.threshold < 32, String(iso.threshold));
    const frac = readSensor(iso, frame).values.frac;
    assert.ok(frac > 30 && frac < 70, String(frac));
    // One it has already is its own.
    const kept = asSensorType({ ...area, threshold: 25 }, 'isoArea', frame);
    assert.equal(kept.threshold, 25);
    // With no frame at hand it waits for one.
    assert.equal(asSensorType(area, 'isoArea').threshold, undefined);
  });

  test('a sensor changes type only to a type of its own group', () => {
    const ring: VirtualSensor = { id: 'r', kind: 'ring', x1: 0.5, y1: 0.5, x2: 0.7, y2: 0.5 };
    assert.equal(asSensorType(ring, 'area', frame), ring);
    assert.equal(asSensorType(area, 'flux', frame), area);
    assert.equal(asSensorType(area, 'area', frame), area);
  });
});

describe('what a list holds of kinds this version does not know', () => {
  const known: VirtualSensor = { id: 'k', kind: 'rate', x1: 0.5, y1: 0.5, x2: 0.5, y2: 0.5 };
  const later = { id: 'u', kind: 'spectrum', x1: 0.1, y1: 0.1, x2: 0.2, y2: 0.2, bands: [1, 2, 3], nested: { a: 1 } };
  const raw = [later, known, { id: 'broken', kind: 'area' }, null, 7, { kind: 'spectrum' }, { ...later, bands: [] }];

  test('it is neither drawn nor read', () => {
    assert.deepEqual(cleanSensors(raw), [known]);
  });

  test('it is found, as it came, once', () => {
    assert.deepEqual(unknownSensors(raw), [later]);
    assert.equal(unknownSensors(raw)[0], later);
    assert.deepEqual(unknownSensors(undefined), []);
    assert.deepEqual(unknownSensors([known]), []);
  });

  test('a list written back carries it, after the ones this version knows', () => {
    const moved = { ...known, x1: 0.6 };
    const added: VirtualSensor = { id: 'n', kind: 'area', x1: 0.1, y1: 0.1, x2: 0.3, y2: 0.3 };
    const kept = sensorsToKeep([moved, added], raw);
    assert.deepEqual(kept, [moved, added, later]);
    // …and again from that list: nothing is doubled, nothing drifts.
    assert.deepEqual(sensorsToKeep(cleanSensors(kept), kept), kept);
    // Every known one deleted: the unknown one is still the document's.
    assert.deepEqual(sensorsToKeep([], kept), [later]);
    // An id this version has since given to a sensor of its own is that sensor's.
    assert.deepEqual(sensorsToKeep([{ ...known, id: 'u' }], raw), [{ ...known, id: 'u' }]);
  });
});
