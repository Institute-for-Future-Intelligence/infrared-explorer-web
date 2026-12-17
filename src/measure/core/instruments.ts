/*
 * The instruments put on a thermal picture, as one list.
 *
 * There are twenty: a thermometer, a thermoruler, a thermoprotractor, a heat
 * flow arrow, and the sixteen virtual sensors (virtualSensors.ts). They are
 * kept in three places on a recording — the thermometers, the profile lines,
 * the sensors — each with the fields it was first written with, and that is
 * not changed here: a recording made by any version opens in every other.
 * What is the same about them is said once, in INSTRUMENT_SPECS: each is a
 * SHAPE (which pixels it takes: a spot — a point or a region — or a path
 * along which they are taken in order), a READING (what is made of them) and,
 * for some, a CONVERSION (a physical law that turns the reading into a heat
 * flux, a power, an energy). So a list of every instrument on the picture, a
 * menu, a catalog or a chart asks this table what an instrument is, and does
 * not need to know where it is kept.
 *
 * Pure: it imports the sensors' own catalog and nothing else. The website
 * runs the same file (its scripts/sync-lab-core.mjs copies it to
 * src/measure/core/; edit it here, never there).
 */

import {
  MAX_PROBES,
  REGION_KINDS,
  SENSOR_KINDS,
  SENSOR_SPECS,
  SensorChannel,
  SensorFrame,
  SensorKind,
  VirtualSensor,
  defaultThreshold,
  isRegionKind,
} from './virtualSensors';

/** The four instruments that are not virtual sensors, by the names the code has for them. */
export type BasicInstrumentKind =
  | 'thermometer'
  | 'ruler'
  | 'protractor'
  | 'heatFlow';

export type InstrumentKind = BasicInstrumentKind | SensorKind;

/** Where a recording keeps an instrument: its thermometers, its profile lines, or its sensors. */
export type InstrumentStore = 'thermometers' | 'profileLines' | 'sensors';

/**
 * What an instrument takes from the picture. `spot`: a set of pixels — a point is a region of no size.
 * `path`: the temperatures along a line, in order.
 */
export type ShapeClass = 'spot' | 'path';

/** The shapes an instrument is drawn as. A kind lists the ones it may be: nothing is implied by its class. */
export type ShapeForm =
  | 'point'
  | 'rect'
  | 'ellipse'
  | 'segment'
  | 'polyline'
  | 'arc'
  | 'ring';

/** What is made of the pixels a shape takes. `none`: nothing — a length scale reads no temperature. */
export type ReadingKind =
  // of a spot
  | 'temperature'
  | 'stats'
  | 'distribution'
  | 'isotherm'
  | 'hotSpot'
  | 'flow'
  // of a path
  | 'profile'
  | 'gradient'
  | 'front'
  | 'edge'
  | 'width'
  | 'extremes'
  // of several spots
  | 'difference'
  | 'emissivity'
  | 'none';

/** The physical law laid over a reading: q = k·|∇T|; q = εσ(T⁴ − T₀⁴) + h(T − T₀); Q = m·c·ΔT. */
export type ConversionKind = 'conduction' | 'heatLoss' | 'calorimeter';

/** How a catalog sorts the instruments: by what is put on the picture. */
export type InstrumentGroup = 'points' | 'lines' | 'areas';

export interface InstrumentSpec {
  kind: InstrumentKind;
  /** What it is called ("Heat loss sensor"). */
  name: string;
  /** Its name as a "Type" menu lists it ("Heat Loss"). */
  typeName: string;
  group: InstrumentGroup;
  shapeClass: ShapeClass;
  /** The shapes it may be; the first is the one it is put down as. */
  forms: ShapeForm[];
  /** For one that reads several spots: how few and how many. */
  probes?: { min: number; max: number };
  reading: ReadingKind;
  conversion?: ConversionKind;
  /** Its readings; the first is the one it is named for. */
  channels: SensorChannel[];
  store: InstrumentStore;
  /** The letter its label starts with ("T3", "R1", "S2"). */
  labelPrefix: 'T' | 'R' | 'P' | 'H' | 'S';
  /** One line: what it measures. */
  what: string;
  /** One line: what it is for. */
  use: string;
}

const BASIC: Record<BasicInstrumentKind, InstrumentSpec> = {
  thermometer: {
    kind: 'thermometer',
    name: 'Thermometer',
    typeName: 'Thermometer',
    group: 'points',
    shapeClass: 'spot',
    forms: ['point', 'rect', 'ellipse'],
    reading: 'temperature',
    channels: [{ key: 'T', label: 'T', name: 'Temperature', quantity: 'temp' }],
    store: 'thermometers',
    labelPrefix: 'T',
    what: 'The temperature at a point, or the mean over a rectangle or an ellipse.',
    use: 'How one place warms or cools: its curve against time is the first thing a recording shows.',
  },
  ruler: {
    kind: 'ruler',
    name: 'Thermoruler',
    typeName: 'Thermoruler',
    group: 'lines',
    shapeClass: 'path',
    forms: ['segment', 'polyline'],
    reading: 'profile',
    channels: [
      {
        key: 'mean',
        label: 'T̄',
        name: 'Mean temperature along the line',
        quantity: 'temp',
      },
    ],
    store: 'profileLines',
    labelPrefix: 'R',
    what: 'The temperature at every point along a line, which can be folded to follow what it is laid on.',
    use: 'How heat spreads along a rod or across a wall: the whole profile at one moment, not one point of it.',
  },
  protractor: {
    kind: 'protractor',
    name: 'Thermoprotractor',
    typeName: 'Thermoprotractor',
    group: 'lines',
    shapeClass: 'path',
    forms: ['arc'],
    reading: 'profile',
    channels: [
      {
        key: 'mean',
        label: 'T̄',
        name: 'Mean temperature along the arc',
        quantity: 'temp',
      },
    ],
    store: 'profileLines',
    labelPrefix: 'P',
    what: 'The temperature against the angle round an arc, on up to five rings.',
    use: 'Whether heat spreads evenly every way from a point, and how it falls off with distance.',
  },
  heatFlow: {
    kind: 'heatFlow',
    name: 'Heat flow arrow',
    typeName: 'Heat Flow Arrow',
    group: 'areas',
    shapeClass: 'spot',
    forms: ['ellipse', 'rect'],
    reading: 'flow',
    channels: [
      {
        key: 'drop',
        label: 'ΔT',
        name: 'Temperature drop across the region, along the flow',
        quantity: 'dtemp',
      },
      {
        key: 'dir',
        label: 'θ',
        name: 'Direction heat flows in',
        quantity: 'angle',
      },
      {
        key: 'mean',
        label: 'T̄',
        name: 'Mean temperature of the region',
        quantity: 'temp',
      },
    ],
    store: 'profileLines',
    labelPrefix: 'H',
    what: 'Which way heat runs across a region, and how far the temperature falls along the way.',
    use: 'An arrow from hot to cold: heat flows down the temperature slope, and the arrow shows where to.',
  },
};

// What the sensors' own catalog does not say of each kind: which shapes it may be, what it makes of the
// pixels, and the law laid over that. Everything else of a sensor's row is read from SENSOR_SPECS.
const SENSOR_ROWS: Record<
  SensorKind,
  {
    group: InstrumentGroup;
    shapeClass: ShapeClass;
    forms: ShapeForm[];
    reading: ReadingKind;
    conversion?: ConversionKind;
  }
> = {
  delta: {
    group: 'points',
    shapeClass: 'spot',
    forms: ['point', 'rect', 'ellipse'],
    reading: 'difference',
  },
  rate: {
    group: 'points',
    shapeClass: 'spot',
    forms: ['point'],
    reading: 'temperature',
  },
  emissivity: {
    group: 'points',
    shapeClass: 'spot',
    forms: ['point'],
    reading: 'emissivity',
  },
  gradient: {
    group: 'lines',
    shapeClass: 'path',
    forms: ['segment'],
    reading: 'gradient',
    conversion: 'conduction',
  },
  front: {
    group: 'lines',
    shapeClass: 'path',
    forms: ['segment'],
    reading: 'front',
  },
  edge: {
    group: 'lines',
    shapeClass: 'path',
    forms: ['segment'],
    reading: 'edge',
  },
  width: {
    group: 'lines',
    shapeClass: 'path',
    forms: ['segment'],
    reading: 'width',
  },
  ring: {
    group: 'lines',
    shapeClass: 'path',
    forms: ['ring'],
    reading: 'extremes',
  },
  scale: {
    group: 'lines',
    shapeClass: 'path',
    forms: ['segment'],
    reading: 'none',
  },
  area: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['rect', 'ellipse'],
    reading: 'stats',
  },
  spread: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['rect', 'ellipse'],
    reading: 'distribution',
  },
  isoArea: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['rect', 'ellipse'],
    reading: 'isotherm',
  },
  hotSpot: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['rect', 'ellipse'],
    reading: 'hotSpot',
  },
  calorimeter: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['rect', 'ellipse'],
    reading: 'temperature',
    conversion: 'calorimeter',
  },
  loss: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['rect', 'ellipse'],
    reading: 'temperature',
    conversion: 'heatLoss',
  },
  flux: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['ellipse', 'rect'],
    reading: 'flow',
    conversion: 'conduction',
  },
};

const sensorRow = (kind: SensorKind): InstrumentSpec => {
  const spec = SENSOR_SPECS[kind];
  const row = SENSOR_ROWS[kind];
  return {
    kind,
    name: spec.name,
    typeName: spec.typeName,
    ...row,
    // (An emissivity sensor's two points are a reference and a place to read: always two.)
    ...(spec.probes
      ? { probes: { min: 2, max: MAX_PROBES } }
      : spec.geometry === 'pair'
      ? { probes: { min: 2, max: 2 } }
      : {}),
    channels: spec.channels,
    store: 'sensors',
    labelPrefix: 'S',
    what: spec.what,
    use: spec.use,
  };
};

export const INSTRUMENT_SPECS: Record<InstrumentKind, InstrumentSpec> = {
  ...BASIC,
  ...(Object.fromEntries(
    SENSOR_KINDS.map(kind => [kind, sensorRow(kind)]),
  ) as Record<SensorKind, InstrumentSpec>),
};

const GROUP_ORDER: InstrumentGroup[] = ['points', 'lines', 'areas'];

/** Every kind, as a catalog lists them: points, then lines, then areas; the four basic ones lead theirs. */
export const INSTRUMENT_KINDS: InstrumentKind[] = GROUP_ORDER.flatMap(group =>
  [...(Object.keys(BASIC) as BasicInstrumentKind[]), ...SENSOR_KINDS].filter(
    kind => INSTRUMENT_SPECS[kind].group === group,
  ),
);

export const INSTRUMENT_GROUPS: { group: InstrumentGroup; title: string }[] = [
  { group: 'points', title: 'Points' },
  { group: 'lines', title: 'Lines' },
  { group: 'areas', title: 'Areas' },
];

export const isInstrumentKind = (v: unknown): v is InstrumentKind =>
  typeof v === 'string' && v in INSTRUMENT_SPECS;

/** Whether none of a kind's readings can be had from one picture: it needs a recording's clock. */
export const needsClock = (kind: InstrumentKind) => {
  const { channels } = INSTRUMENT_SPECS[kind];
  return channels.length > 0 && channels.every(c => c.time);
};

/** Whether a kind's first reading — the one it is named for — needs the frames around this one. */
export const firstReadingNeedsClock = (kind: InstrumentKind) =>
  !!INSTRUMENT_SPECS[kind].channels[0]?.time;

/** Whether any of a kind's readings waits for the picture's length scale. */
export const usesLengthScale = (kind: InstrumentKind) =>
  INSTRUMENT_SPECS[kind].channels.some(c => c.scale);

// ---- From one store to another ------------------------------------------------------------------------
// A thermometer and some of the sensors are one instrument read in different ways, as the kinds of one
// type group are (virtualSensors.ts asSensorType): a thermometer at a point and a rate sensor read the
// same point, a thermometer over an area and every sensor of a region the same rectangle or ellipse. But
// they are kept in different places, so turning one into the other is taking it out of its store and
// putting what it becomes into the other's — where it stood, with the outline it had, under a label of
// the other's letter. Which may become which, and what the shape of the one is as the other, is said
// here; the taking out and the putting in is whoever holds the stores. (A version that knows no sensors
// does not show a thermometer that has become one.)

/** A thermometer's place and measuring area, as every version keeps them: fractions of the frame. */
export interface ThermometerSpot {
  x: number;
  y: number;
  /** A point, or a rectangle or an ellipse `width` × `height` about it. */
  area: 'point' | 'rect' | 'ellipse';
  width: number;
  height: number;
}

/** The sensors a thermometer with this measuring area can be turned into, in the library's order. */
export const thermometerTypes = (area: ThermometerSpot['area']): SensorKind[] =>
  area === 'point' ? ['rate'] : REGION_KINDS;

/** Whether a sensor can be turned into a thermometer: a rate sensor (a point), or one that reads a region. */
export const becomesThermometer = (kind: SensorKind): boolean =>
  kind === 'rate' || isRegionKind(kind);

/** What a thermometer brings to the sensor it becomes: its kind, its place and shape, and what it draws. */
export type SensorOfThermometer = Pick<
  VirtualSensor,
  'kind' | 'x1' | 'y1' | 'x2' | 'y2' | 'ellipse' | 'log' | 'threshold'
>;

const inFrame = (v: number) => Math.min(1, Math.max(0, v));

/**
 * A thermometer as a sensor of `kind`: at its point, or over its rectangle or ellipse (what of it hangs
 * off the picture cut away — a thermometer reads nothing there either). The temperature the thermometer
 * read stays on the chart beside the new kind's own first reading, where the kind takes it: a rate
 * sensor's T, a region's mean. A kind that counts past a temperature starts from the middle of what is
 * under it in `frame`, as a new one does. Null where a thermometer of this measuring area is not turned
 * into that kind.
 */
export function sensorOfThermometer(
  spot: ThermometerSpot,
  kind: SensorKind,
  frame?: SensorFrame | null,
): SensorOfThermometer | null {
  if (!thermometerTypes(spot.area).includes(kind)) return null;
  const out: SensorOfThermometer =
    spot.area === 'point'
      ? {
          kind,
          x1: inFrame(spot.x),
          y1: inFrame(spot.y),
          x2: inFrame(spot.x),
          y2: inFrame(spot.y),
        }
      : {
          kind,
          x1: inFrame(spot.x - spot.width / 2),
          y1: inFrame(spot.y - spot.height / 2),
          x2: inFrame(spot.x + spot.width / 2),
          y2: inFrame(spot.y + spot.height / 2),
        };
  if (spot.area === 'ellipse') out.ellipse = true;
  const { channels, params } = SENSOR_SPECS[kind];
  const same = channels.find(c =>
    spot.area === 'point'
      ? c.key === 'T' && c.quantity === 'temp'
      : c.meaning === 'regionMean',
  );
  if (same && same !== channels[0])
    out.log = channels
      .filter(c => c === channels[0] || c === same)
      .map(c => c.key);
  if (frame && params.some(p => p.key === 'threshold')) {
    const threshold = defaultThreshold({ id: '', ...out }, frame);
    if (threshold != null) out.threshold = threshold;
  }
  return out;
}

/**
 * A sensor as a thermometer: at a rate sensor's point, or with a region's rectangle or ellipse as its
 * measuring area. What the sensor was set up with — a temperature to count past, a mass — is not a
 * thermometer's to keep. Null for a sensor that is not turned into one.
 */
export function thermometerOfSensor(
  sensor: Pick<VirtualSensor, 'kind' | 'x1' | 'y1' | 'x2' | 'y2' | 'ellipse'>,
): ThermometerSpot | null {
  if (!becomesThermometer(sensor.kind)) return null;
  if (!isRegionKind(sensor.kind))
    return { x: sensor.x1, y: sensor.y1, area: 'point', width: 0, height: 0 };
  return {
    x: (sensor.x1 + sensor.x2) / 2,
    y: (sensor.y1 + sensor.y2) / 2,
    area: sensor.ellipse ? 'ellipse' : 'rect',
    width: Math.abs(sensor.x2 - sensor.x1),
    height: Math.abs(sensor.y2 - sensor.y1),
  };
}
