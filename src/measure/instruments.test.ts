import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  INSTRUMENT_GROUPS,
  INSTRUMENT_KINDS,
  INSTRUMENT_SPECS,
  THERMOMETER_TEMPERATURE,
  ThermometerSpot,
  becomesThermometer,
  catalogChannels,
  firstReadingNeedsClock,
  heatFlowOfSpot,
  isInstrumentKind,
  isOffered,
  needsClock,
  regionTypes,
  retiredSensors,
  sensorOfThermometer,
  showsMoreThanTemperature,
  spotOfHeatFlow,
  thermometerAsSensor,
  thermometerOfRetiredSensor,
  thermometerOfSensor,
  thermometerPicks,
  thermometerTypes,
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
  isOfferedKind,
  isRegionKind,
  kindVariants,
  listedKind,
  loggedChannels,
  offeredTypesOf,
  primaryChannel,
  readSensor,
  sensorChannels,
  sensorSeries,
  sensorTypeName,
  sensorTypes,
  sensorTypesOf,
  sensorsToKeep,
  spotDistribution,
  unknownSensors,
  withLogged,
  withPrimary,
} from './core/virtualSensors';

describe('the list of instruments', () => {
  test('eighteen: the four basic ones and every sensor, each once', () => {
    assert.equal(INSTRUMENT_KINDS.length, 18);
    assert.equal(new Set(INSTRUMENT_KINDS).size, 18);
    for (const kind of ['thermometer', 'ruler', 'protractor', 'heatFlow', ...SENSOR_KINDS])
      assert.ok(isInstrumentKind(kind) && INSTRUMENT_KINDS.includes(kind), kind);
    assert.ok(!isInstrumentKind('spiral'));
    // (An area sensor and a rate sensor were two more until 2026-12-18: both are the thermometer.)
    assert.ok(!isInstrumentKind('area') && !isInstrumentKind('rate'));
    for (const kind of INSTRUMENT_KINDS) assert.equal(INSTRUMENT_SPECS[kind].kind, kind);
  });

  test('what each sensor makes of its pixels, and the law over that, is the one its arithmetic runs on', () => {
    // (The table the arithmetic is looked up in — SENSOR_SPECS — and the one a menu or a catalog asks.)
    const table: Record<string, [string, string?]> = {
      delta: ['difference'],
      emissivity: ['emissivity'],
      gradient: ['gradient', 'conduction'],
      front: ['front'],
      edge: ['edge'],
      width: ['width'],
      ring: ['extremes'],
      scale: ['none'],
      spread: ['distribution'],
      isoArea: ['isotherm'],
      hotSpot: ['hotSpot'],
      calorimeter: ['temperature', 'calorimeter'],
      loss: ['temperature', 'heatLoss'],
      flux: ['flow', 'conduction'],
    };
    assert.deepEqual(Object.keys(table).sort(), [...SENSOR_KINDS].sort());
    for (const kind of SENSOR_KINDS) {
      const [reading, conversion] = table[kind];
      assert.equal(SENSOR_SPECS[kind].reading, reading, kind);
      assert.equal(SENSOR_SPECS[kind].conversion, conversion, kind);
      assert.equal(INSTRUMENT_SPECS[kind].reading, reading, kind);
      assert.equal(INSTRUMENT_SPECS[kind].conversion, conversion, kind);
      assert.equal('conversion' in INSTRUMENT_SPECS[kind], conversion != null, kind);
    }
    // The thermometer's readings are the arithmetic's too: it is read there as a kind of its own.
    assert.equal(INSTRUMENT_SPECS.thermometer.reading, 'thermometer');
    assert.equal(INSTRUMENT_SPECS.thermometer.reading, SENSOR_SPECS.thermometer.reading);
    assert.equal(INSTRUMENT_SPECS.thermometer.channels, SENSOR_SPECS.thermometer.channels);
    assert.deepEqual(
      INSTRUMENT_SPECS.thermometer.channels.map((c) => c.key),
      ['T', 'sd', 'max', 'min', 'rate', 'median', 'spread'],
    );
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
    const spot = ['point', 'rect', 'ellipse', 'annulus'];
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
    assert.deepEqual(of('points'), ['thermometer', 'delta', 'emissivity']);
    assert.deepEqual(of('lines'), ['ruler', 'protractor', 'ring', 'gradient', 'front', 'edge', 'width', 'scale']);
    assert.deepEqual(of('areas'), ['heatFlow', 'flux', 'spread', 'isoArea', 'hotSpot', 'calorimeter', 'loss']);
    // In the list, each group's kinds are together and in that order.
    assert.deepEqual(INSTRUMENT_KINDS, [...of('points'), ...of('lines'), ...of('areas')]);
  });

  test('which need a recording’s clock, and which a length scale', () => {
    assert.ok(!INSTRUMENT_KINDS.some(needsClock), 'every kind reads something from one picture');
    assert.deepEqual(INSTRUMENT_KINDS.filter(firstReadingNeedsClock), ['calorimeter']);
    // (An isotherm area reads in pixels² without one: it does not wait. A heat flow arrow's flux does.)
    assert.deepEqual(INSTRUMENT_KINDS.filter(usesLengthScale), ['gradient', 'heatFlow', 'flux', 'loss']);
  });
});

describe('the kinds to pick', () => {
  const notOffered = SENSOR_KINDS.filter((k) => !isOfferedKind(k));

  test('four sensors are read by a basic instrument now, and one is another kind’s second way', () => {
    assert.deepEqual([...notOffered].sort(), ['edge', 'flux', 'gradient', 'ring', 'spread']);
    assert.equal(SENSOR_SPECS.gradient.readBy, 'ruler');
    assert.equal(SENSOR_SPECS.ring.readBy, 'protractor');
    assert.equal(SENSOR_SPECS.flux.readBy, 'heatFlow');
    assert.equal(SENSOR_SPECS.spread.readBy, 'thermometer');
    assert.equal(SENSOR_SPECS.edge.variantOf, 'front');
    // The instrument that reads it has what the sensor was put down for: its first reading's quantity.
    for (const kind of notOffered) {
      const by = SENSOR_SPECS[kind].readBy;
      if (!by) continue;
      const first = SENSOR_SPECS[kind].channels[0];
      assert.ok(
        INSTRUMENT_SPECS[by].channels.some((c) => c.quantity === first.quantity),
        `${kind} ${first.key} on ${by}`,
      );
    }
    // Every one of them is still a sensor a list keeps, reads and draws.
    for (const kind of notOffered) {
      assert.ok(INSTRUMENT_KINDS.includes(kind), kind);
      assert.ok(cleanSensor({ id: 'x', kind, x1: 0.2, y1: 0.2, x2: 0.6, y2: 0.6 }), kind);
    }
  });

  test('a catalog has a card for the basic four and the nine sensors left', () => {
    assert.deepEqual(INSTRUMENT_KINDS.filter(isOffered), [
      'thermometer',
      'delta',
      'emissivity',
      'ruler',
      'protractor',
      'front',
      'width',
      'scale',
      'heatFlow',
      'isoArea',
      'hotSpot',
      'calorimeter',
      'loss',
    ]);
  });

  test('a second way of working is listed under the kind it is one of', () => {
    assert.equal(listedKind('edge'), 'front');
    assert.equal(listedKind('front'), 'front');
    assert.equal(listedKind('spread'), 'spread');
    assert.deepEqual(kindVariants('front'), ['front', 'edge']);
    assert.deepEqual(kindVariants('width'), ['width']);
    // Its card says what either way reads, each symbol once, what needs a clock last.
    const card = catalogChannels('front');
    const labels = card.map((c) => c.label);
    assert.equal(new Set(labels).size, labels.length);
    for (const c of [...SENSOR_SPECS.front.channels, ...SENSOR_SPECS.edge.channels])
      assert.ok(labels.includes(c.label));
    const firstTimed = card.findIndex((c) => c.time);
    if (firstTimed >= 0) assert.ok(card.slice(firstTimed).every((c) => c.time));
    // A kind with one way, and a basic instrument: its own readings.
    assert.equal(catalogChannels('width'), SENSOR_SPECS.width.channels);
    assert.equal(catalogChannels('heatFlow'), INSTRUMENT_SPECS.heatFlow.channels);
  });

  test('a sensor’s Type lists the kinds to pick, and its own whatever it is', () => {
    const of = (kind: (typeof SENSOR_KINDS)[number]) => offeredTypesOf({ kind });
    assert.deepEqual(of('front'), ['front', 'width']);
    assert.deepEqual(of('width'), ['front', 'width']);
    // An edge sensor is the list's front sensor; a gradient ruler is still named as what it is.
    assert.deepEqual(of('edge'), ['edge', 'width']);
    assert.deepEqual(of('gradient'), ['gradient', 'front', 'width']);
    assert.deepEqual(of('spread'), ['spread', 'isoArea', 'hotSpot', 'calorimeter', 'loss']);
    assert.deepEqual(of('isoArea'), ['isoArea', 'hotSpot', 'calorimeter', 'loss']);
    assert.deepEqual(of('delta'), ['delta', 'emissivity']);
    // Every one is a type the sensor can be (asSensorType takes the ones no longer listed, too).
    for (const kind of SENSOR_KINDS) for (const k of of(kind)) assert.ok(sensorTypesOf({ kind }).includes(k));
    assert.equal(asSensorType({ id: 'x', kind: 'front', x1: 0.1, y1: 0.5, x2: 0.9, y2: 0.5 }, 'edge').kind, 'edge');
  });

  test('a region is read by a thermometer, a heat flow arrow or a region sensor', () => {
    assert.deepEqual(regionTypes(), ['thermometer', 'heatFlow', 'isoArea', 'hotSpot', 'calorimeter', 'loss']);
    assert.deepEqual(regionTypes('loss'), regionTypes());
    assert.deepEqual(regionTypes('spread'), [
      'thermometer',
      'heatFlow',
      'spread',
      'isoArea',
      'hotSpot',
      'calorimeter',
      'loss',
    ]);
  });

  test('a heat flow arrow’s region is the spot a thermometer reads, there and back', () => {
    const rect: ThermometerSpot = { x: 0.5, y: 0.4, area: 'rect', width: 0.2, height: 0.3 };
    const oval: ThermometerSpot = { ...rect, area: 'ellipse' };
    assert.deepEqual(heatFlowOfSpot(rect), { cx: 0.5, cy: 0.4, rx: 0.1, ry: 0.15, kind: 'rect' });
    assert.deepEqual(heatFlowOfSpot(oval), { cx: 0.5, cy: 0.4, rx: 0.1, ry: 0.15 });
    for (const spot of [rect, oval]) assert.deepEqual(spotOfHeatFlow(heatFlowOfSpot(spot)!), spot);
    // An arrow needs a region.
    assert.equal(heatFlowOfSpot({ ...rect, area: 'point' }), null);
    assert.equal(heatFlowOfSpot({ ...rect, width: 0 }), null);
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
  kind: 'calorimeter',
  name: 'Plate',
  colorIndex: 3,
  x1: 0.2,
  y1: 0.25,
  x2: 0.6,
  y2: 0.75,
  ellipse: true,
  log: ['Q', 'T'],
};

describe('a region sensor and its types', () => {
  test('its types are the kinds that read a box', () => {
    assert.deepEqual(
      REGION_KINDS,
      SENSOR_KINDS.filter((k) => SENSOR_SPECS[k].geometry === 'box'),
    );
    for (const kind of ['calorimeter', 'loss', 'isoArea', 'hotSpot', 'spread'] as const) {
      assert.ok(REGION_KINDS.includes(kind), kind);
      assert.deepEqual(sensorTypes(kind), REGION_KINDS, kind);
    }
    for (const kind of ['flux', 'ring', 'delta', 'scale', 'front', 'thermometer'] as const)
      assert.ok(!isRegionKind(kind), kind);
    for (const kind of ['flux', 'ring', 'scale', 'thermometer'] as const) assert.deepEqual(sensorTypes(kind), [], kind);
  });

  test('a type is named by its kind, and no two alike', () => {
    assert.equal(sensorTypeName('calorimeter'), 'Calorimeter');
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

  test('another type is the same region under the same name, its label on the new type’s first reading', () => {
    const loss: VirtualSensor = asSensorType({ ...area, primary: 'P' }, 'loss', frame);
    assert.equal(loss.kind, 'loss');
    for (const key of ['id', 'name', 'colorIndex', 'x1', 'y1', 'x2', 'y2', 'ellipse'] as const)
      assert.equal(loss[key], area[key], key);
    assert.ok(!('primary' in loss));
    assert.equal(primaryChannel(loss)?.key, 'q');
    // What it reads is what a heat loss sensor put there reads.
    const { id: _id, ...placed } = loss;
    assert.deepEqual(readSensor(loss, frame).values, readSensor({ id: 'b', ...placed }, frame).values);
    // Nothing in it a document refuses.
    assert.deepEqual(cleanSensor(loss), loss);
    assert.equal(area.kind, 'calorimeter');
    assert.deepEqual(area.log, ['Q', 'T']);
  });

  test('on the chart, a reading the new type takes too stays; one it does not is the new type’s first', () => {
    const drawn = (s: VirtualSensor) => loggedChannels(s).map((c) => c.key);
    // The region's mean temperature is the same reading under each type's own key.
    assert.deepEqual(drawn(asSensorType(area, 'loss', frame)), ['q', 'T']);
    assert.deepEqual(drawn(asSensorType({ ...area, log: ['T'] }, 'loss', frame)), ['T']);
    assert.deepEqual(drawn(asSensorType({ ...area, kind: 'loss', log: ['T'] }, 'calorimeter', frame)), ['T']);
    // A key by itself carries nothing: P is what a surface gives off, or what a mass takes in.
    assert.deepEqual(drawn(asSensorType({ ...area, kind: 'loss', log: ['P', 'T'] }, 'calorimeter', frame)), ['Q', 'T']);
    assert.deepEqual(drawn(asSensorType({ ...area, kind: 'loss', log: ['P'] }, 'calorimeter', frame)), ['Q']);
    // A type that has no mean temperature among its readings.
    assert.deepEqual(drawn(asSensorType(area, 'spread', frame)), ['spread']);
    // Nothing said, nothing kept: the new type's own default. Nothing drawn stays nothing drawn.
    const plain = { ...area };
    delete plain.log;
    assert.ok(!('log' in asSensorType(plain, 'loss', frame)));
    assert.deepEqual(asSensorType({ ...area, log: [] }, 'loss', frame).log, []);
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
    assert.equal(asSensorType(ring, 'spread', frame), ring);
    assert.equal(asSensorType(area, 'flux', frame), area);
    assert.equal(asSensorType(area, 'calorimeter', frame), area);
    // The thermometer is no type of a sensor's: that turn goes to another store (thermometerOfSensor).
    assert.equal(asSensorType(area, 'thermometer', frame), area);
    assert.equal(asSensorType(area, 'front', frame), area);
  });
});

describe('the line sensors and the pair sensors have types too', () => {
  const line: VirtualSensor = { id: 'l', kind: 'gradient', name: 'Rod', x1: 0.1, y1: 0.5, x2: 0.9, y2: 0.5, k: 237 };
  const pair: VirtualSensor = { id: 'p', kind: 'delta', x1: 0.2, y1: 0.5, x2: 0.8, y2: 0.5 };

  test('a line from A to B is a gradient ruler, a front, an edge or a width sensor', () => {
    assert.deepEqual(sensorTypes('gradient'), ['gradient', 'front', 'edge', 'width']);
    for (const kind of sensorTypes('gradient')) assert.equal(SENSOR_SPECS[kind].geometry, 'line', kind);
    // A length scale is a line and no instrument: it is not one of them.
    assert.deepEqual(sensorTypes('scale'), []);
    const front = asSensorType(line, 'front', frame);
    assert.equal(front.kind, 'front');
    for (const key of ['id', 'name', 'x1', 'y1', 'x2', 'y2', 'k'] as const) assert.equal(front[key], line[key], key);
    // It starts halfway through what is under it, and so reads at once.
    assert.ok(front.threshold != null && front.threshold > 22 && front.threshold < 38, String(front.threshold));
    assert.ok(Number.isFinite(readSensor(front, frame).values.pos));
    assert.deepEqual(cleanSensor(front), front);
    // And back: what it was set up with is still there.
    assert.equal(asSensorType(asSensorType(front, 'width', frame), 'gradient', frame).k, 237);
  });

  test('two points are a differential thermometer or an emissivity sensor', () => {
    assert.deepEqual(sensorTypes('delta'), ['delta', 'emissivity']);
    assert.deepEqual(sensorTypesOf(pair), ['delta', 'emissivity']);
    const eps: VirtualSensor = asSensorType({ ...pair, areaB: { shape: 'rect', w: 0.1, h: 0.1 } }, 'emissivity', frame);
    assert.equal(eps.kind, 'emissivity');
    // Measuring areas are a differential thermometer's own.
    assert.ok(!('areaB' in eps));
    assert.deepEqual(cleanSensor(eps), eps);
    assert.equal(asSensorType(eps, 'delta', frame).kind, 'delta');
  });

  test('a differential thermometer of more than two probes is no pair, and has no types', () => {
    const three = { ...pair, more: [{ x: 0.5, y: 0.2 }] };
    assert.deepEqual(sensorTypesOf(three), []);
    assert.equal(asSensorType(three, 'emissivity', frame), three);
  });
});

describe('which reading the label shows, and which the chart draws, are two picks', () => {
  const plain: VirtualSensor = { id: 'a', kind: 'hotSpot', x1: 0.2, y1: 0.25, x2: 0.6, y2: 0.75 };
  const drawn = (s: VirtualSensor) => loggedChannels(s).map((c) => c.key);

  test('with nothing said, both are the reading the kind is named for', () => {
    assert.equal(primaryChannel(plain)?.key, 'T');
    assert.deepEqual(drawn(plain), ['T']);
    assert.equal(primaryChannel({ ...plain, kind: 'scale' }), null);
    // A differential thermometer draws every difference; each probe writes its own reading.
    const delta: VirtualSensor = { ...plain, kind: 'delta', more: [{ x: 0.5, y: 0.5 }] };
    assert.deepEqual(drawn(delta), ['dT', 'dT3']);
  });

  test('a sensor from before the label had a pick of its own shows the first reading it draws', () => {
    assert.equal(primaryChannel({ ...plain, log: ['y', 'x'] })?.key, 'x');
    assert.equal(primaryChannel({ ...plain, log: ['y'] })?.key, 'y');
  });

  test('the label’s pick changes nothing on the chart', () => {
    const picked = withPrimary({ ...plain, log: ['T', 'y'] }, 'speed');
    assert.equal(primaryChannel(picked)?.key, 'speed');
    assert.deepEqual(drawn(picked), ['T', 'y']);
    assert.deepEqual(drawn(withPrimary(plain, 'x')), ['T']);
    assert.ok(!('log' in withPrimary(plain, 'x')));
    // A reading it does not take is no pick.
    assert.equal(withPrimary(plain, 'q'), plain);
    assert.deepEqual(cleanSensor(picked), picked);
    assert.ok(!('primary' in cleanSensor({ ...plain, primary: 'q' })!));
  });

  test('a reading switched on or off on the chart leaves the label where it was', () => {
    // The label followed the list: what it shows is written down before the list changes.
    const old = { ...plain, log: ['x', 'y'] };
    const without = withLogged(old, 'x', false);
    assert.deepEqual(drawn(without), ['y']);
    assert.equal(primaryChannel(without)?.key, 'x');
    const more = withLogged(plain, 'y', true);
    assert.deepEqual(drawn(more), ['T', 'y']);
    assert.equal(primaryChannel(more)?.key, 'T');
    // In the kind's own order, whatever order they were switched on in.
    assert.deepEqual(drawn(withLogged(withLogged(plain, 'speed', true), 'x', true)), ['T', 'x', 'speed']);
    assert.equal(withLogged(plain, 'q', true), plain);
    // A pick of its own is left alone.
    assert.equal(withLogged(withPrimary(plain, 'speed'), 'T', false).primary, 'speed');
    // A sensor of probes has no one reading on its label, and gets none.
    const delta: VirtualSensor = { ...plain, kind: 'delta' };
    assert.ok(!('primary' in withLogged(delta, 'T', true)));
    assert.deepEqual(drawn(withLogged(delta, 'T', true)), ['dT', 'T']);
  });

  test('every reading can be switched off: the sensor is still read, and one can be switched on again', () => {
    const none = withLogged(plain, 'T', false);
    assert.deepEqual(none.log, []);
    assert.deepEqual(drawn(none), []);
    assert.equal(primaryChannel(none)?.key, 'T');
    assert.ok(Number.isFinite(readSensor(none, frame).values.T));
    // A document keeps the empty list — it is not the same as no list.
    assert.deepEqual(cleanSensor(none), none);
    assert.deepEqual(cleanSensor({ ...plain, log: [] })?.log, []);
    assert.deepEqual(drawn(withLogged(none, 'y', true)), ['y']);
    // A list that names nothing the sensor reads is no list: its default again.
    assert.ok(!('log' in cleanSensor({ ...plain, log: ['q', 7] })!));
    assert.deepEqual(drawn({ ...plain, log: ['q'] }), ['T']);
  });

  test('the same reading under two kinds’ own keys is marked as one', () => {
    const meant = (kind: VirtualSensor['kind']) =>
      sensorChannels({ kind })
        .filter((c) => c.meaning)
        .map((c) => [c.key, c.meaning]);
    assert.deepEqual(meant('loss'), [['T', 'regionMean']]);
    assert.deepEqual(meant('calorimeter'), [['T', 'regionMean']]);
    // A hot-spot tracker's T is the spot's, not the region's mean.
    assert.deepEqual(meant('hotSpot'), []);
    // No kind has two readings that are the same one.
    for (const kind of SENSOR_KINDS) {
      const meanings = SENSOR_SPECS[kind].channels.map((c) => c.meaning).filter(Boolean);
      assert.equal(new Set(meanings).size, meanings.length, kind);
    }
  });
});

describe('what a list holds of kinds this version does not know', () => {
  const known: VirtualSensor = { id: 'k', kind: 'hotSpot', x1: 0.4, y1: 0.4, x2: 0.6, y2: 0.6 };
  const later = { id: 'u', kind: 'spectrum', x1: 0.1, y1: 0.1, x2: 0.2, y2: 0.2, bands: [1, 2, 3], nested: { a: 1 } };
  const raw = [later, known, { id: 'broken', kind: 'spread' }, null, 7, { kind: 'spectrum' }, { ...later, bands: [] }];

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
    const added: VirtualSensor = { id: 'n', kind: 'spread', x1: 0.1, y1: 0.1, x2: 0.3, y2: 0.3 };
    const kept = sensorsToKeep([moved, added], raw);
    assert.deepEqual(kept, [moved, added, later]);
    // …and again from that list: nothing is doubled, nothing drifts.
    assert.deepEqual(sensorsToKeep(cleanSensors(kept), kept), kept);
    // Every known one deleted: the unknown one is still the document's.
    assert.deepEqual(sensorsToKeep([], kept), [later]);
    // An id this version has since given to a sensor of its own is that sensor's.
    assert.deepEqual(sensorsToKeep([{ ...known, id: 'u' }], raw), [{ ...known, id: 'u' }]);
  });

  test('a rate or an area sensor is not such a kind: it is a thermometer now, and the list goes on without it', () => {
    const rate = { id: 'r', kind: 'rate', x1: 0.5, y1: 0.5, x2: 0.5, y2: 0.5 };
    const region = { id: 'g', kind: 'area', x1: 0.1, y1: 0.1, x2: 0.3, y2: 0.3 };
    const old = [rate, later, region, known];
    assert.deepEqual(cleanSensors(old), [known]);
    assert.deepEqual(unknownSensors(old), [later]);
    assert.deepEqual(sensorsToKeep(cleanSensors(old), old), [known, later]);
  });
});

describe('a thermometer and the sensors that read the same place', () => {
  const point: ThermometerSpot = { x: 0.4, y: 0.6, area: 'point', width: 0.15, height: 0.15 };
  const rect: ThermometerSpot = { x: 0.5, y: 0.5, area: 'rect', width: 0.2, height: 0.3 };
  const oval: ThermometerSpot = { ...rect, area: 'ellipse' };
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} ≈ ${b}`);

  // (The region sensors that are kinds to pick: a distribution sensor's readings are the thermometer's own.)
  const TYPES = REGION_KINDS.filter(isOfferedKind);

  test('which may become which', () => {
    assert.deepEqual(thermometerTypes('point'), []);
    assert.deepEqual(thermometerTypes('rect'), TYPES);
    assert.deepEqual(thermometerTypes('ellipse'), TYPES);
    assert.deepEqual(TYPES, ['isoArea', 'hotSpot', 'calorimeter', 'loss']);
    // Any region sensor becomes a thermometer — a distribution sensor too, though none is made of one.
    for (const kind of SENSOR_KINDS) assert.equal(becomesThermometer(kind), isRegionKind(kind), kind);
    assert.equal(sensorOfThermometer(rect, 'spread'), null);
    // A thermometer at a point is no region — it has no other type — and one over an area no line.
    assert.equal(sensorOfThermometer(point, 'isoArea'), null);
    assert.equal(sensorOfThermometer(rect, 'gradient'), null);
    assert.equal(sensorOfThermometer(rect, 'thermometer'), null);
    assert.equal(thermometerOfSensor({ kind: 'gradient', x1: 0.1, y1: 0.1, x2: 0.5, y2: 0.5 }), null);
  });

  test('an area: the same rectangle or ellipse, there and back', () => {
    for (const spot of [rect, oval]) {
      for (const kind of TYPES) {
        const made = sensorOfThermometer(spot, kind)!;
        assert.equal(made.kind, kind);
        near(made.x1, 0.4);
        near(made.y1, 0.35);
        near(made.x2, 0.6);
        near(made.y2, 0.65);
        assert.equal(made.ellipse, spot.area === 'ellipse' ? true : undefined, kind);
        const back = thermometerOfSensor(made)!;
        assert.equal(back.area, spot.area);
        near(back.x, spot.x);
        near(back.y, spot.y);
        near(back.width, spot.width);
        near(back.height, spot.height);
        // What it becomes is a sensor as a document keeps one.
        assert.ok(cleanSensor({ id: 'x', ...made }), kind);
      }
    }
  });

  test('the mean it read stays on the chart where the new kind reads it', () => {
    const logged = (kind: (typeof REGION_KINDS)[number]) => sensorOfThermometer(rect, kind)!.log;
    assert.deepEqual(logged('loss'), [SENSOR_SPECS.loss.channels[0].key, 'T']);
    assert.deepEqual(logged('calorimeter'), [SENSOR_SPECS.calorimeter.channels[0].key, 'T']);
    // These read no mean temperature: their own first reading alone.
    for (const kind of ['isoArea', 'hotSpot'] as const) assert.equal(logged(kind), undefined, kind);
    for (const kind of TYPES) {
      const made = cleanSensor({ id: 'x', ...sensorOfThermometer(rect, kind)! })!;
      assert.equal(loggedChannels(made)[0].key, SENSOR_SPECS[kind].channels[0].key, kind);
    }
  });

  test('what hangs off the picture is cut away', () => {
    const made = sensorOfThermometer({ x: 0.05, y: 0.95, area: 'rect', width: 0.3, height: 0.3 }, 'hotSpot')!;
    assert.deepEqual([made.x1, made.y2], [0, 1]);
    near(made.x2, 0.2);
    near(made.y1, 0.8);
  });

  test('a kind that counts past a temperature starts from the middle of what is under it', () => {
    const made = sensorOfThermometer(rect, 'isoArea', frame)!;
    assert.ok(typeof made.threshold === 'number' && Number.isFinite(made.threshold));
    assert.equal(
      made.threshold,
      asSensorType({ id: 'x', ...sensorOfThermometer(rect, 'hotSpot')! }, 'isoArea', frame).threshold,
    );
    // …and none without a frame, nor for a kind that has no such number.
    assert.equal(sensorOfThermometer(rect, 'isoArea')!.threshold, undefined);
    assert.equal(sensorOfThermometer(rect, 'hotSpot', frame)!.threshold, undefined);
  });
});

describe('a thermometer read as a sensor', () => {
  const point: ThermometerSpot = { x: 0.4, y: 0.6, area: 'point', width: 0.15, height: 0.15 };
  const rect: ThermometerSpot = { x: 0.5, y: 0.5, area: 'rect', width: 0.2, height: 0.3 };
  const keys = (s: VirtualSensor) => sensorChannels(s).map((c) => c.key);
  const drawn = (s: VirtualSensor) => loggedChannels(s).map((c) => c.key);

  test('at its point, its measuring area that point’s; its temperature always on the chart', () => {
    const at = thermometerAsSensor(point, null, 't1');
    assert.deepEqual(at, { id: 't1', kind: 'thermometer', x1: 0.4, y1: 0.6, x2: 0.4, y2: 0.6, log: ['T'] });
    assert.deepEqual(keys(at), ['T', 'rate']);
    const over = thermometerAsSensor(rect, undefined, 't2');
    assert.deepEqual(over.areaA, { shape: 'rect', w: 0.2, h: 0.3 });
    assert.deepEqual(keys(over), ['T', 'sd', 'max', 'min', 'rate', 'median', 'spread']);
    assert.equal(primaryChannel(over)?.key, THERMOMETER_TEMPERATURE);
    assert.deepEqual(drawn(over), ['T']);
    // It is not a sensor a list keeps.
    assert.equal(cleanSensor(over), null);
  });

  test('what was picked on it is read back, less what it cannot read', () => {
    const picked = thermometerAsSensor(rect, { primary: 'sd', log: ['max', 'rate', 'nonsense'] }, 't');
    assert.equal(primaryChannel(picked)?.key, 'sd');
    assert.deepEqual(drawn(picked), ['T', 'max', 'rate']);
    // At a point there is no area to be uneven: the pick is none, and its temperature shows.
    const bare = thermometerAsSensor(point, { primary: 'sd', log: ['T', 'max', 'rate'] }, 't');
    assert.equal(primaryChannel(bare)?.key, 'T');
    assert.deepEqual(drawn(bare), ['T', 'rate']);
  });

  test('what it keeps of the picks: nothing for its temperature alone', () => {
    const plain = thermometerAsSensor(rect, null, 't');
    assert.deepEqual(thermometerPicks(plain), {});
    assert.deepEqual(thermometerPicks(withPrimary(plain, 'T')), {});
    assert.deepEqual(thermometerPicks(withPrimary(plain, 'max')), { primary: 'max' });
    assert.deepEqual(thermometerPicks(withLogged(plain, 'rate', true)), { log: ['T', 'rate'] });
    // Its temperature cannot be taken off the chart: read back, it is there again.
    const off = withLogged(withLogged(plain, 'sd', true), 'T', false);
    const kept = thermometerPicks(off);
    assert.deepEqual(kept.log, ['T', 'sd']);
    assert.deepEqual(drawn(thermometerAsSensor(rect, kept, 't')), ['T', 'sd']);
    // There and back is the same sensor.
    const full = thermometerAsSensor(rect, { primary: 'min', log: ['T', 'sd', 'min'] }, 't');
    assert.deepEqual(thermometerAsSensor(rect, thermometerPicks(full), 't'), full);
  });

  test('one that shows more than its temperature says so', () => {
    assert.equal(showsMoreThanTemperature(point, null), false);
    assert.equal(showsMoreThanTemperature(rect, {}), false);
    assert.equal(showsMoreThanTemperature(rect, { primary: 'T', log: ['T'] }), false);
    assert.equal(showsMoreThanTemperature(point, { log: ['T', 'rate'] }), true);
    assert.equal(showsMoreThanTemperature(rect, { primary: 'sd' }), true);
    // A pick it cannot read — an area's, on a thermometer at a point — shows nothing more.
    assert.equal(showsMoreThanTemperature(point, { primary: 'sd', log: ['max'] }), false);
  });

  test('over an area it reads how its temperatures are spread, of the cells its mean is of', () => {
    // (The frame warms from left to right: the area spans 28 °C to 32 °C.)
    const over = thermometerAsSensor(rect, null, 't');
    const { values } = readSensor(over, frame);
    const spot = spotDistribution(over, frame)!;
    assert.equal(values.median, spot.median);
    assert.equal(values.spread, spot.high - spot.low);
    assert.ok(Math.abs(values.median - 30) < 0.2, String(values.median));
    assert.ok(values.spread > 3.2 && values.spread < 4, String(values.spread));
    assert.ok(values.min < spot.low && spot.high < values.max);
    // Every cell of the area once (the thermometer's own sampler: the cells its 20 × 24 px touch), coldest first.
    assert.ok(spot.temps.length >= 20 * 24 && spot.temps.length <= 21 * 25, String(spot.temps.length));
    assert.ok(spot.temps.every((t, i) => i === 0 || spot.temps[i - 1] <= t));
    // (Its coldest and hottest are places, each a little smoothed: at the two ends, to a tenth of a degree.)
    assert.ok(Math.abs(spot.temps[0] - values.min) < 0.1);
    assert.ok(Math.abs(spot.temps[spot.temps.length - 1] - values.max) < 0.1);
    // At a point there is nothing to be spread, and a line has no region.
    const at = thermometerAsSensor(point, null, 't');
    assert.equal(spotDistribution(at, frame), null);
    assert.equal('median' in readSensor(at, frame).values, false);
    assert.equal(spotDistribution({ id: 'g', kind: 'gradient', x1: 0.1, y1: 0.5, x2: 0.9, y2: 0.5 }, frame), null);
    // A distribution sensor a recording still carries reads its own region the same way.
    const kept: VirtualSensor = { id: 'd', kind: 'spread', x1: 0.4, y1: 0.35, x2: 0.6, y2: 0.65 };
    const of = spotDistribution(kept, frame)!;
    const read = readSensor(kept, frame).values;
    assert.equal(read.median, of.median);
    assert.equal(read.spread, of.high - of.low);
    assert.ok(Math.abs(of.median - values.median) < 0.3);
  });

  test('its rate is the slope of its temperature', () => {
    const s = thermometerAsSensor(point, { log: ['T', 'rate'] }, 't');
    const times = [0, 1, 2, 3, 4];
    const warming = (k: number): SensorFrame => ({ temps: temps.map((t) => t + 0.5 * k), width: W, height: H });
    const series = sensorSeries(
      s,
      times,
      times.map((k) => readSensor(s, warming(k))),
    );
    for (const v of series.rate) assert.ok(Math.abs(v - 0.5) < 1e-4, String(v));
  });
});

describe('the two sensors that are the thermometer now', () => {
  test('a rate sensor: a thermometer at its point, its label on the rate', () => {
    const made = thermometerOfRetiredSensor({
      id: 'r',
      kind: 'rate',
      name: ' Rod ',
      colorIndex: 2,
      x1: 0.4,
      y1: 0.6,
      x2: 0.4,
      y2: 0.6,
    })!;
    assert.deepEqual(made, {
      id: 'r',
      name: 'Rod',
      colorIndex: 2,
      spot: { x: 0.4, y: 0.6, area: 'point', width: 0, height: 0 },
      picks: { primary: 'rate', log: ['T', 'rate'] },
    });
    // One that also drew its temperature and showed it on its label.
    const both = thermometerOfRetiredSensor({
      id: 'r',
      kind: 'rate',
      x1: 0.4,
      y1: 0.6,
      x2: 0.4,
      y2: 0.6,
      log: ['rate', 'T'],
      primary: 'T',
    })!;
    assert.deepEqual(both.picks, { log: ['T', 'rate'] });
  });

  test('an area sensor: a thermometer over its rectangle or ellipse, showing what it showed', () => {
    const region = { id: 'g', kind: 'area', x1: 0.2, y1: 0.25, x2: 0.6, y2: 0.75, ellipse: true };
    const made = thermometerOfRetiredSensor(region)!;
    assert.equal(made.spot.area, 'ellipse');
    for (const [key, value] of [
      ['x', 0.4],
      ['y', 0.5],
      ['width', 0.4],
      ['height', 0.5],
    ] as const)
      assert.ok(Math.abs(made.spot[key] - value) < 1e-12, key);
    // With nothing said it showed its mean: the thermometer's temperature, and nothing to keep.
    assert.deepEqual(made.picks, {});
    assert.equal('name' in made, false);
    const picked = thermometerOfRetiredSensor({
      ...region,
      ellipse: false,
      log: ['mean', 'sd', 'max'],
      primary: 'max',
    })!;
    assert.equal(picked.spot.area, 'rect');
    assert.deepEqual(picked.picks, { primary: 'max', log: ['T', 'sd', 'max'] });
    // One that drew nothing still showed its first reading on its label.
    assert.deepEqual(thermometerOfRetiredSensor({ ...region, log: [] })!.picks, {});
    assert.deepEqual(thermometerOfRetiredSensor({ ...region, log: ['sd'] })!.picks, {
      primary: 'sd',
      log: ['T', 'sd'],
    });
  });

  test('nothing else is one, and a list gives each once', () => {
    assert.equal(thermometerOfRetiredSensor({ id: 'k', kind: 'hotSpot', x1: 0.4, y1: 0.4, x2: 0.6, y2: 0.6 }), null);
    assert.equal(thermometerOfRetiredSensor({ id: 'b', kind: 'area' }), null);
    assert.equal(thermometerOfRetiredSensor({ kind: 'rate', x1: 0, y1: 0, x2: 0, y2: 0 }), null);
    assert.equal(thermometerOfRetiredSensor(null), null);
    const rate = { id: 'r', kind: 'rate', x1: 0.5, y1: 0.5, x2: 0.5, y2: 0.5 };
    const list = [
      rate,
      { id: 'k', kind: 'hotSpot', x1: 0.4, y1: 0.4, x2: 0.6, y2: 0.6 },
      { ...rate },
      { ...rate, id: 'q' },
      7,
    ];
    assert.deepEqual(
      retiredSensors(list).map((r) => r.id),
      ['r', 'q'],
    );
    assert.deepEqual(retiredSensors(undefined), []);
  });
});
