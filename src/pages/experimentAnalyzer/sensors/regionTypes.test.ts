import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  SENSOR_KINDS,
  SENSOR_SPECS,
  SensorFrame,
  VirtualSensor,
  cleanSensor,
  loggedChannels,
  readSensor,
} from '../../../measure/core/virtualSensors';
import { REGION_KINDS, asRegionType, isRegionKind, regionTypeName } from './regionTypes';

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
    for (const kind of ['area', 'calorimeter', 'loss', 'isoArea', 'hotSpot', 'spread'] as const)
      assert.ok(REGION_KINDS.includes(kind), kind);
    for (const kind of ['flux', 'ring', 'delta', 'rate', 'scale'] as const) assert.ok(!isRegionKind(kind), kind);
  });

  test('a type is named by its kind, and no two alike', () => {
    assert.equal(regionTypeName('area'), 'Area');
    assert.equal(regionTypeName('isoArea'), 'Isotherm Area');
    assert.equal(regionTypeName('loss'), 'Heat Loss');
    assert.equal(regionTypeName('hotSpot'), 'Hot-spot Tracker');
    assert.equal(new Set(REGION_KINDS.map(regionTypeName)).size, REGION_KINDS.length);
  });

  test('another type is the same region under the same name, logging the new type’s first reading', () => {
    const loss = asRegionType(area, 'loss', frame);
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
    const calorimeter = asRegionType(loss, 'calorimeter', frame);
    assert.deepEqual(
      loggedChannels(calorimeter).map((c) => c.key),
      ['Q'],
    );
  });

  test('what it was set up with is kept, so it is there when it is that type again', () => {
    const calorimeter: VirtualSensor = { ...area, kind: 'calorimeter', massG: 250, specificHeat: 0.9 };
    const back = asRegionType(asRegionType(calorimeter, 'spread', frame), 'calorimeter', frame);
    assert.equal(back.massG, 250);
    assert.equal(back.specificHeat, 0.9);
  });

  test('a type that counts past a temperature starts halfway through what is under it, once', () => {
    const iso = asRegionType(area, 'isoArea', frame);
    assert.ok(iso.threshold != null && iso.threshold > 24 && iso.threshold < 32, String(iso.threshold));
    const frac = readSensor(iso, frame).values.frac;
    assert.ok(frac > 30 && frac < 70, String(frac));
    // One it has already is its own.
    const kept = asRegionType({ ...area, threshold: 25 }, 'isoArea', frame);
    assert.equal(kept.threshold, 25);
    // With no frame at hand it waits for one.
    assert.equal(asRegionType(area, 'isoArea').threshold, undefined);
  });

  test('nothing but a region sensor changes type, and only to a type', () => {
    const ring: VirtualSensor = { id: 'r', kind: 'ring', x1: 0.5, y1: 0.5, x2: 0.7, y2: 0.5 };
    assert.equal(asRegionType(ring, 'area', frame), ring);
    assert.equal(asRegionType(area, 'flux', frame), area);
    assert.equal(asRegionType(area, 'area', frame), area);
  });
});
