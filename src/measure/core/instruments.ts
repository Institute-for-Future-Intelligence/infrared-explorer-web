/*
 * The instruments put on a thermal picture, as one list.
 *
 * There are eighteen: a thermometer, a thermoruler, a thermoprotractor, a
 * heat flow arrow, and the fourteen virtual sensors (virtualSensors.ts; an
 * area sensor and a rate sensor were two more until 2026-12-18, and are a
 * thermometer's readings now). Five of the sensors are no longer kinds to
 * pick (2026-12-20): what a gradient ruler, a ring sensor, a heat flux
 * sensor and a distribution sensor read is a reading of the thermoruler, the
 * thermoprotractor, the heat flow arrow and the area thermometer, and an
 * edge sensor is a front sensor's second way of finding its place
 * (isOffered) — a recording that carries one still opens with it. They are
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
 * Pure: it imports the sensors' own catalog and the shape of a heat flow
 * arrow's region (probeShapes.ts), and nothing else. The website
 * runs the same file (its scripts/sync-lab-core.mjs copies it to
 * src/measure/core/; edit it here, never there).
 */

import type { FlowShape } from './probeShapes';
import {
  ConversionKind,
  MAX_PROBES,
  ReadingKind,
  REGION_KINDS,
  RETIRED_SENSOR_KINDS,
  SENSOR_KINDS,
  SENSOR_SPECS,
  SensorChannel,
  SensorFrame,
  SensorKind,
  VirtualSensor,
  defaultThreshold,
  isOfferedKind,
  isRegionKind,
  kindVariants,
  sensorChannels,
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

/**
 * The shapes an instrument is drawn as. A kind lists the ones it may be: nothing is implied by its class.
 * (`annulus` is the band between an ellipse and the hole in its middle — the measuring area a
 * thermometer calls its Ring; `ring` is the line round a circle, a path.)
 */
export type ShapeForm =
  | 'point'
  | 'rect'
  | 'ellipse'
  | 'annulus'
  | 'segment'
  | 'polyline'
  | 'arc'
  | 'ring';

// What is made of the pixels a shape takes (ReadingKind), and the physical law laid over that
// (ConversionKind): said where the sensors' arithmetic reads them, each by the function of its name.
export type { ConversionKind, ReadingKind } from './virtualSensors';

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
    forms: ['point', 'rect', 'ellipse', 'annulus'],
    // (What it reads is the sensors' arithmetic's too: virtualSensors.ts reads a thermometer as a kind of
    // its own, and says its readings there.)
    reading: SENSOR_SPECS.thermometer.reading,
    channels: SENSOR_SPECS.thermometer.channels,
    store: 'thermometers',
    labelPrefix: 'T',
    what: SENSOR_SPECS.thermometer.what,
    use: SENSOR_SPECS.thermometer.use,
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
      // (A gradient ruler's reading until 2026-12-20. Of a straight thermoruler: a folded one has no one
      // slope from A to B.)
      {
        key: 'grad',
        label: 'dT/dx',
        name: 'Temperature gradient, from A to B',
        quantity: 'grad',
        signed: true,
      },
    ],
    store: 'profileLines',
    labelPrefix: 'R',
    what: 'The temperature at every point along a line, and its slope from A to B. It can be folded to follow what it is laid on.',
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
      // (A ring sensor's readings until 2026-12-20: of the arc itself — a full circle or any part of
      // one — not of its inner rings.)
      {
        key: 'range',
        label: 'ΔT',
        name: 'Hottest − coldest along the arc',
        quantity: 'dtemp',
      },
      // (The two angles are named after the temperature each is the place of: θ alone was the hottest
      // point's until 2026-12-23, when the coldest point's — which the arc already marked and read the
      // temperature of — became a reading too. The keys are the ones a line's `primary` keeps.)
      {
        key: 'hot',
        label: 'θ(Tmax)',
        name: 'Angle of the hottest point, from A',
        quantity: 'angle',
      },
      {
        key: 'cold',
        label: 'θ(Tmin)',
        name: 'Angle of the coldest point, from A',
        quantity: 'angle',
      },
      {
        key: 'max',
        label: 'Tmax',
        name: 'Hottest along the arc',
        quantity: 'temp',
      },
      {
        key: 'min',
        label: 'Tmin',
        name: 'Coldest along the arc',
        quantity: 'temp',
      },
    ],
    store: 'profileLines',
    labelPrefix: 'P',
    what: 'The temperature against the angle round an arc, on up to five rings — and where along it it is hottest and coldest.',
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
      // (A heat flux sensor's reading until 2026-12-20, as is `q` below: of the arrow's own plane — the
      // drop over the length it is taken across.)
      {
        key: 'grad',
        label: '|∇T|',
        name: 'Size of the temperature gradient',
        quantity: 'grad',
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
      // (With what the surface is made of — its conductivity, kept on the arrow — and a length scale.)
      {
        key: 'q',
        label: 'q',
        name: 'Conducted heat flux, k·|∇T|',
        quantity: 'flux',
        scale: true,
      },
    ],
    store: 'profileLines',
    labelPrefix: 'H',
    what: 'Which way heat runs across a region, how far the temperature falls along the way, and how steeply.',
    use: 'An arrow from hot to cold: heat flows down the temperature slope, and the arrow shows where to.',
  },
};

// What the sensors' own catalog does not say of each kind: its class of shape and the forms it may be.
// Everything else of a sensor's row is read from SENSOR_SPECS — what it makes of the pixels and the law
// laid over that too, which its arithmetic runs on.
const SENSOR_ROWS: Record<
  Exclude<SensorKind, 'thermometer'>,
  {
    group: InstrumentGroup;
    shapeClass: ShapeClass;
    forms: ShapeForm[];
  }
> = {
  delta: {
    group: 'points',
    shapeClass: 'spot',
    forms: ['point', 'rect', 'ellipse'],
  },
  emissivity: {
    group: 'points',
    shapeClass: 'spot',
    forms: ['point'],
  },
  gradient: {
    group: 'lines',
    shapeClass: 'path',
    forms: ['segment'],
  },
  front: {
    group: 'lines',
    shapeClass: 'path',
    forms: ['segment'],
  },
  edge: {
    group: 'lines',
    shapeClass: 'path',
    forms: ['segment'],
  },
  width: {
    group: 'lines',
    shapeClass: 'path',
    forms: ['segment'],
  },
  ring: {
    group: 'lines',
    shapeClass: 'path',
    forms: ['ring'],
  },
  scale: {
    group: 'lines',
    shapeClass: 'path',
    forms: ['segment'],
  },
  spread: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['rect', 'ellipse'],
  },
  isoArea: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['rect', 'ellipse'],
  },
  hotSpot: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['rect', 'ellipse'],
  },
  calorimeter: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['rect', 'ellipse'],
  },
  loss: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['rect', 'ellipse'],
  },
  flux: {
    group: 'areas',
    shapeClass: 'spot',
    forms: ['ellipse', 'rect'],
  },
};

const sensorRow = (
  kind: Exclude<SensorKind, 'thermometer'>,
): InstrumentSpec => {
  const spec = SENSOR_SPECS[kind];
  const row = SENSOR_ROWS[kind];
  return {
    kind,
    name: spec.name,
    typeName: spec.typeName,
    ...row,
    reading: spec.reading,
    ...(spec.conversion ? { conversion: spec.conversion } : {}),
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
    SENSOR_KINDS.map(kind => [
      kind,
      sensorRow(kind as Exclude<SensorKind, 'thermometer'>),
    ]),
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

/**
 * Whether a kind is one to pick: every basic instrument, and the sensors that are neither read by one of
 * those now nor another sensor's second way of working (virtualSensors.ts isOfferedKind). A catalog has a
 * card for each of these and for no other kind.
 */
export const isOffered = (kind: InstrumentKind): boolean =>
  kind in BASIC || isOfferedKind(kind as SensorKind);

/**
 * What a catalog's card says a kind reads: its own readings and those of its other ways of working (a
 * front sensor's edge), each symbol once, the ones that need a clock last.
 */
export function catalogChannels(kind: InstrumentKind): SensorChannel[] {
  const own = INSTRUMENT_SPECS[kind].channels;
  if (kind in BASIC) return own;
  const ways = kindVariants(kind as SensorKind);
  if (ways.length < 2) return own;
  const all: SensorChannel[] = [];
  for (const c of ways.flatMap(k => SENSOR_SPECS[k].channels))
    if (!all.some(a => a.label === c.label)) all.push(c);
  return [...all.filter(c => !c.time), ...all.filter(c => c.time)];
}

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
// A thermometer over an area and the sensors of a region are one instrument read in different ways, as
// the kinds of one type group are (virtualSensors.ts asSensorType): they read the same rectangle or
// ellipse. But they are kept in different places, so turning one into the other is taking it out of its
// store and putting what it becomes into the other's — where it stood, with the outline it had, under a
// label of the other's letter. Which may become which, and what the shape of the one is as the other, is
// said here; the taking out and the putting in is whoever holds the stores. (A version that knows no
// sensors does not show a thermometer that has become one.) A thermometer at a point is turned into
// nothing: how fast it changes is a reading of its own.

/** A thermometer's place and measuring area, as every version keeps them: fractions of the frame. */
export interface ThermometerSpot {
  x: number;
  y: number;
  /**
   * A point, or a rectangle or an ellipse `width` × `height` about it — or a ring: that ellipse with a
   * hole of its own shape in its middle.
   */
  area: 'point' | 'rect' | 'ellipse' | 'ring';
  width: number;
  height: number;
  /** A ring's hole, as a part of its outline each way (regionSample.ts ringInner: absent = half). */
  inner?: number;
}

/** Whether a measuring area is one a region sensor or a heat flow arrow reads too: a whole region. */
export const isWholeRegion = (
  area: ThermometerSpot['area'],
): area is 'rect' | 'ellipse' => area === 'rect' || area === 'ellipse';

/**
 * The sensors a thermometer with this measuring area can be turned into, in the library's order: the
 * region sensors that are kinds to pick. None for a point, and none for a ring — only a thermometer
 * reads one.
 */
export const thermometerTypes = (area: ThermometerSpot['area']): SensorKind[] =>
  isWholeRegion(area) ? REGION_KINDS.filter(isOfferedKind) : [];

// A heat flow arrow reads a rectangle or an ellipse too, so it is one more instrument a region is read
// by (2026-12-20): a thermometer over an area, a sensor of a region and a heat flow arrow are turned
// into one another. The arrow is kept with the profile lines, so that is a third store a turn crosses.

/**
 * The instruments a region is read by, as a "Type" menu lists them for any one of them: the thermometer,
 * the heat flow arrow, then the region sensors that are kinds to pick — and `own`, the kind of the sensor
 * that asks, whatever it is.
 */
export const regionTypes = (own?: SensorKind): InstrumentKind[] => [
  'thermometer',
  'heatFlow',
  ...REGION_KINDS.filter(k => k === own || isOfferedKind(k)),
];

/** A heat flow arrow's region as the spot a thermometer or a region sensor reads. */
export const spotOfHeatFlow = (
  flow: Pick<FlowShape, 'cx' | 'cy' | 'rx' | 'ry' | 'kind'>,
): ThermometerSpot => ({
  x: flow.cx,
  y: flow.cy,
  area: flow.kind === 'rect' ? 'rect' : 'ellipse',
  width: 2 * flow.rx,
  height: 2 * flow.ry,
});

/**
 * A thermometer's measuring area, or a region sensor's region (thermometerOfSensor), as a heat flow
 * arrow's region: the same rectangle or ellipse. Its lattice of measure points is whoever puts it on the
 * picture's to fit (probeShapes.ts fitFlowGrid). Null for a point: an arrow needs a region — and for a
 * ring, which an arrow does not read.
 */
export function heatFlowOfSpot(spot: ThermometerSpot): FlowShape | null {
  if (!isWholeRegion(spot.area) || !(spot.width > 0) || !(spot.height > 0))
    return null;
  return {
    cx: spot.x,
    cy: spot.y,
    rx: spot.width / 2,
    ry: spot.height / 2,
    ...(spot.area === 'rect' ? { kind: 'rect' as const } : {}),
  };
}

/** Whether a sensor can be turned into a thermometer: one that reads a region. */
export const becomesThermometer = (kind: SensorKind): boolean =>
  isRegionKind(kind);

/** What a thermometer brings to the sensor it becomes: its kind, its place and shape, and what it draws. */
export type SensorOfThermometer = Pick<
  VirtualSensor,
  'kind' | 'x1' | 'y1' | 'x2' | 'y2' | 'ellipse' | 'log' | 'threshold'
>;

const inFrame = (v: number) => Math.min(1, Math.max(0, v));

/**
 * A thermometer over an area as a sensor of `kind`: over its rectangle or ellipse (what of it hangs off
 * the picture cut away — a thermometer reads nothing there either). The temperature the thermometer read
 * stays on the chart beside the new kind's own first reading, where the kind takes it: a region's mean.
 * A kind that counts past a temperature starts from the middle of what is under it in `frame`, as a new
 * one does. Null where a thermometer of this measuring area is not turned into that kind.
 */
export function sensorOfThermometer(
  spot: ThermometerSpot,
  kind: SensorKind,
  frame?: SensorFrame | null,
): SensorOfThermometer | null {
  if (!thermometerTypes(spot.area).includes(kind)) return null;
  const out: SensorOfThermometer = {
    kind,
    x1: inFrame(spot.x - spot.width / 2),
    y1: inFrame(spot.y - spot.height / 2),
    x2: inFrame(spot.x + spot.width / 2),
    y2: inFrame(spot.y + spot.height / 2),
  };
  if (spot.area === 'ellipse') out.ellipse = true;
  const { channels, params } = SENSOR_SPECS[kind];
  const same = channels.find(c => c.meaning === 'regionMean');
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
 * A sensor of a region as a thermometer: its rectangle or ellipse is the measuring area. What the sensor
 * was set up with — a temperature to count past, a mass — is not a thermometer's to keep. Null for a
 * sensor that is not turned into one.
 */
export function thermometerOfSensor(
  sensor: Pick<VirtualSensor, 'kind' | 'x1' | 'y1' | 'x2' | 'y2' | 'ellipse'>,
): ThermometerSpot | null {
  if (!becomesThermometer(sensor.kind)) return null;
  return boxAsSpot(sensor);
}

const boxAsSpot = (
  box: Pick<VirtualSensor, 'x1' | 'y1' | 'x2' | 'y2' | 'ellipse'>,
): ThermometerSpot => ({
  x: (box.x1 + box.x2) / 2,
  y: (box.y1 + box.y2) / 2,
  area: box.ellipse ? 'ellipse' : 'rect',
  width: Math.abs(box.x2 - box.x1),
  height: Math.abs(box.y2 - box.y1),
});

// ---- A thermometer's readings --------------------------------------------------------------------------
// A thermometer reads more than its temperature: how fast that changes, and — over a measuring area —
// how uneven the area is and its hottest and coldest points (until 2026-12-18 those were two sensors of
// their own, a rate sensor and an area sensor, put where a thermometer could stand), and how its
// temperatures are spread (a distribution sensor's readings until 2026-12-20). It is read by the
// sensors' arithmetic, as a sensor of the kind 'thermometer' made of it here — never kept as one: a
// thermometer stays where a recording keeps its thermometers, and takes two optional fields there, which
// of its readings its label shows and which the chart draws (the same two picks a sensor has:
// virtualSensors.ts primaryChannel / loggedChannels). A version that knows neither field shows the
// thermometer as it always did: its temperature.

/** The key of a thermometer's temperature: the reading it always has, and the chart always draws. */
export const THERMOMETER_TEMPERATURE = 'T';

/** Which of its readings a thermometer shows, as its document keeps them: both absent = its temperature. */
export interface ThermometerPicks {
  /** The reading on its label, by key. */
  primary?: string;
  /** The readings on the chart, by key — its temperature always among them. */
  log?: string[];
}

/**
 * A thermometer as the sensors' arithmetic reads it (readSensor, sensorSeries, sensorChannels,
 * primaryChannel, loggedChannels, withPrimary, withLogged…): at its point, with its measuring area as
 * that point's. Its temperature is always one of the readings the chart draws.
 */
export function thermometerAsSensor(
  spot: ThermometerSpot,
  picks: ThermometerPicks | null | undefined,
  id: string,
): VirtualSensor {
  const out: VirtualSensor = {
    id,
    kind: 'thermometer',
    x1: spot.x,
    y1: spot.y,
    x2: spot.x,
    y2: spot.y,
  };
  if (spot.area !== 'point')
    out.areaA = {
      shape: spot.area,
      w: spot.width,
      h: spot.height,
      ...(spot.area === 'ring' && spot.inner != null
        ? { inner: spot.inner }
        : {}),
    };
  const keys = sensorChannels(out).map(c => c.key);
  const logged = Array.isArray(picks?.log) ? picks.log : [];
  out.log = keys.filter(
    k => k === THERMOMETER_TEMPERATURE || logged.includes(k),
  );
  if (typeof picks?.primary === 'string' && keys.includes(picks.primary))
    out.primary = picks.primary;
  return out;
}

/**
 * What a thermometer keeps of the picks made on it as a sensor (after withPrimary, withLogged): nothing
 * where they say only the default — its temperature on the label, and that alone on the chart.
 */
export function thermometerPicks(
  sensor: Pick<VirtualSensor, 'kind' | 'areaA' | 'primary' | 'log'>,
): ThermometerPicks {
  const keys = sensorChannels(sensor).map(c => c.key);
  const more = keys.filter(
    k => k !== THERMOMETER_TEMPERATURE && sensor.log?.includes(k),
  );
  const out: ThermometerPicks = {};
  if (
    sensor.primary &&
    sensor.primary !== THERMOMETER_TEMPERATURE &&
    keys.includes(sensor.primary)
  )
    out.primary = sensor.primary;
  if (more.length) out.log = [THERMOMETER_TEMPERATURE, ...more];
  return out;
}

/**
 * Whether a thermometer shows more than its temperature — on its label or on the chart: one that does has
 * a row of its own under a time chart, as a sensor has; one that does not is a curve among the others.
 */
export const showsMoreThanTemperature = (
  spot: ThermometerSpot,
  picks: ThermometerPicks | null | undefined,
): boolean => {
  const kept = thermometerPicks(thermometerAsSensor(spot, picks, ''));
  return !!kept.primary || !!kept.log;
};

// ---- The two sensors that are a thermometer now -----------------------------------------------------------
// A list of sensors written before 2026-12-18 may hold an area sensor or a rate sensor. Each is the
// thermometer that stands where it stood and shows what it showed; the list is written back without it
// (virtualSensors.ts unknownSensors does not carry a retired kind).

/** What a retired sensor is as a thermometer. */
export interface RetiredSensor {
  /** The sensor's id in its list: whoever makes the thermometer can tell it has been made already. */
  id: string;
  name?: string;
  colorIndex?: number;
  spot: ThermometerSpot;
  picks: ThermometerPicks;
}

// A reading of the retired kind, as the thermometer's own key.
const RETIRED_KEYS: Record<string, Record<string, string>> = {
  rate: { rate: 'rate', T: THERMOMETER_TEMPERATURE },
  area: { mean: THERMOMETER_TEMPERATURE, sd: 'sd', max: 'max', min: 'min' },
};

const finite = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

/** One entry of a list of sensors as the thermometer it is now; null for anything but a retired kind. */
export function thermometerOfRetiredSensor(raw: unknown): RetiredSensor | null {
  const s = raw as
    | (Partial<VirtualSensor> & { kind?: unknown; colorIndex?: unknown })
    | null
    | undefined;
  if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !s.id)
    return null;
  const kind = s.kind as unknown;
  if (typeof kind !== 'string' || !RETIRED_SENSOR_KINDS.includes(kind))
    return null;
  if (!finite(s.x1) || !finite(s.y1) || !finite(s.x2) || !finite(s.y2))
    return null;
  const keys = RETIRED_KEYS[kind];
  const spot: ThermometerSpot =
    kind === 'rate'
      ? { x: s.x1, y: s.y1, area: 'point', width: 0, height: 0 }
      : boxAsSpot({
          x1: s.x1,
          y1: s.y1,
          x2: s.x2,
          y2: s.y2,
          ellipse: !!s.ellipse,
        });
  // What it drew and what its label showed, as it said them — or as its kind did when it said nothing:
  // its first reading (a rate sensor's rate, an area sensor's mean).
  const first = Object.keys(keys)[0];
  const said = Array.isArray(s.log)
    ? s.log.filter((k): k is string => typeof k === 'string' && k in keys)
    : null;
  const logged = said && (said.length || s.log!.length === 0) ? said : [first];
  const shown =
    typeof s.primary === 'string' && s.primary in keys
      ? s.primary
      : logged[0] ?? first;
  const out: RetiredSensor = {
    id: s.id,
    spot,
    picks: thermometerPicks(
      thermometerAsSensor(
        spot,
        { primary: keys[shown], log: logged.map(k => keys[k]) },
        s.id,
      ),
    ),
  };
  if (typeof s.name === 'string' && s.name.trim()) out.name = s.name.trim();
  if (finite(s.colorIndex)) out.colorIndex = s.colorIndex;
  return out;
}

/** The retired sensors of a document's list, each once, in the list's order. */
export function retiredSensors(raw: unknown): RetiredSensor[] {
  if (!Array.isArray(raw)) return [];
  const out: RetiredSensor[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const t = thermometerOfRetiredSensor(item);
    if (t && !seen.has(t.id)) {
      seen.add(t.id);
      out.push(t);
    }
  }
  return out;
}
