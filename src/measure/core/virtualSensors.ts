/*
 * Virtual sensors: instruments put on a thermal picture that turn its pixels
 * into one logged quantity each.
 *
 * A thermal camera is a temperature at every pixel. A thermometer reads one
 * of them (or a patch), a thermoruler a line of them, a thermoprotractor an
 * arc. Everything here is the next step: a RULE that makes a physical
 * quantity out of several pixels — a difference between two points, the slope
 * along a line, the direction heat runs in, where a front stands, how large
 * the warm patch is, what a surface radiates — so the picture is read with
 * instruments that have no counterpart on a lab bench.
 *
 * A sensor is a place on the picture (two normalized points, read as its
 * geometry says: a point, a pair, a line, a ring or a box) and a kind — a
 * differential thermometer may carry more probes than its two, each a point
 * or an area like a thermometer's (sensorProbes). What a
 * kind reads is in SENSOR_SPECS: its channels, the first of which is the one
 * its label shows. A channel is read from ONE frame (readSensor) — so every
 * sensor works on a still photo — unless it is marked `time`: a rate, a
 * speed, an energy, which need the frames before and after (sensorSeries).
 *
 * A thermometer is read here too, as a kind of its own ('thermometer'): its
 * temperature, how fast that changes and — over a measuring area — how
 * uneven the area is, its hottest and coldest points and how its
 * temperatures are spread. It is not kept in a
 * list of sensors (a recording has its thermometers where it always had
 * them); instruments.ts makes the sensor a thermometer is read as.
 *
 * Pure: no theme, no React, no native, and of the app only regionSample.ts
 * (the cells of a thermometer's measuring area) — the website
 * runs the same file (its scripts/sync-lab-core.mjs copies it to
 * src/measure/core/; edit it here, never there). Positions are normalized
 * (0..1 of the picture). Lengths are in pixels of the THERMAL frame until a
 * scale bar (the 'scale' kind) says how many centimetres a pixel is; angles
 * are degrees as a protractor reads them on screen, 0 to the right and
 * counter-clockwise positive, as in probeShapes.ts.
 */

import {
  type MeasureArea,
  POINT_AREA,
  type RegionSpec,
  regionAverageCelsius,
  regionSpec,
  ringInner,
} from './regionSample';

// ---- What a sensor is ---------------------------------------------------------------------------------

export type SensorKind =
  // (A thermometer as this file reads it. Never one of a list of sensors: SENSOR_KINDS leaves it out.)
  | 'thermometer'
  | 'delta'
  | 'gradient'
  | 'flux'
  | 'front'
  | 'width'
  | 'edge'
  | 'ring'
  | 'loss'
  | 'isoArea'
  | 'hotSpot'
  | 'calorimeter'
  | 'spread'
  | 'emissivity'
  | 'scale';

/**
 * How a sensor's two points are read. `point`: only the first. `pair`: two
 * probes, A and B. `line`: the segment A→B. `ring`: the first is the centre,
 * the second a point of the rim — or, on a ring that is an ellipse
 * (VirtualSensor.ellipse, SensorSpec.oval) or a rectangle (VirtualSensor.rect,
 * SensorSpec.rectangle), a corner of the box about it (ringRadii). `box`: two
 * opposite corners of a rectangle (or of the box an ellipse fills —
 * VirtualSensor.ellipse).
 */
export type SensorGeometry = 'point' | 'pair' | 'line' | 'ring' | 'box';

/**
 * A probe's measuring area, as a thermometer's: a rectangle, an ellipse or a ring about its point, read
 * as the mean of the pixels in it. Without one a probe reads the point it stands on.
 */
export interface ProbeArea {
  shape: 'rect' | 'ellipse' | 'ring';
  /** Its width and height, as parts of the picture's. */
  w: number;
  h: number;
  /**
   * A ring's hole, as a part of its outline each way (regionSample.ts ringInner: absent = half of it).
   * Only a ring carries one.
   */
  inner?: number;
}

/** One probe of a sensor that reads several places (SensorSpec.probes): where it is, and over what. */
export interface SensorProbe {
  x: number;
  y: number;
  area?: ProbeArea;
}

/** What a channel measures, which decides its unit and which channels can share an axis. */
export type Quantity =
  | 'temp' // a temperature, °C
  | 'dtemp' // a temperature difference, K
  | 'rate' // K per second
  | 'grad' // K per pixel (per cm with a scale)
  | 'len' // pixels (cm with a scale)
  | 'speed' // pixels per second (cm/s with a scale)
  | 'angle' // degrees
  | 'percent'
  | 'area' // pixels² (cm² with a scale)
  | 'flux' // W/m²
  | 'power' // W
  | 'energy' // J
  | 'ratio'; // dimensionless

export interface VirtualSensor {
  id: string;
  kind: SensorKind;
  /** Its label ("S3"); kept on it, like a thermometer's, so a delete renumbers nothing. */
  name?: string;
  /** Which of the series colours it draws in. */
  colorIndex?: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /**
   * A box read as the ellipse that fills it. On a ring that may be one (SensorSpec.oval): an ellipse,
   * its axes along the picture's, (x2, y2) a corner of the box about it — absent = a circle.
   */
  ellipse?: boolean;
  /**
   * A ring read over a rectangle about its centre instead of a disc (SensorSpec.rectangle): its sides
   * along the picture's, (x2, y2) a corner of it — absent = a circle.
   */
  rect?: boolean;
  /**
   * flux: the small arrows of the flow at each place inside it (SensorSpec.flowField), drawn under its
   * needle — false = left off; absent = drawn. Only what is shown: the readings are the needle's.
   */
  field?: boolean;
  /**
   * flux: its needle — the large arrow of the flow across the whole of it — false = not drawn; absent =
   * drawn. Only what is shown, as `field` is: it reads and logs the same with or without. Never both
   * off: one of the two stays on the picture.
   */
  needle?: boolean;
  /** delta: the measuring areas of A (x1, y1) and of B (x2, y2); absent = a point. */
  areaA?: ProbeArea;
  areaB?: ProbeArea;
  /** delta: the probes after A and B — C, D, … — each read against A, as B is (sensorProbes). */
  more?: SensorProbe[];
  /** front / isoArea: the temperature that counts, °C. */
  threshold?: number;
  /** isoArea: count what is BELOW the threshold. hotSpot: follow the COLDEST point. */
  below?: boolean;
  /** loss: the surface's emissivity. */
  emissivity?: number;
  /** loss / emissivity: the surroundings' temperature, °C. */
  ambient?: number;
  /** loss: convection coefficient, W/(m²·K). */
  h?: number;
  /** gradient / flux: thermal conductivity, W/(m·K) — with a scale bar, turns a gradient into a heat flux. */
  k?: number;
  /** calorimeter: the mass under the region, grams, and its specific heat, J/(g·K). */
  massG?: number;
  specificHeat?: number;
  /** scale: the real length of the bar, cm. */
  lengthCm?: number;
  /** emissivity: the reference patch's emissivity, and the one the camera was set to. */
  refEmissivity?: number;
  cameraEmissivity?: number;
  /**
   * The channels drawn on the chart, by key; absent = the first one alone (a sensor of probes: every
   * probe's difference). An empty list is none of them: the sensor is still read, and its row is still
   * there to switch one on again.
   */
  log?: string[];
  /**
   * The channel its label shows, by key; absent = the first of `log`, else the kind's first — the one it
   * is named for. Nothing to do with what the chart draws (withLogged).
   */
  primary?: string;
}

export interface SensorChannel {
  key: string;
  /** Its symbol, as the label and the chart write it ("ΔT"). */
  label: string;
  /** What it is, in words ("Temperature difference, B − A"). */
  name: string;
  quantity: Quantity;
  /** Written with its sign ("+3.2"). */
  signed?: boolean;
  /** Needs the frames around this one: there is no reading on a single photo. */
  time?: boolean;
  /** Needs a scale bar (and, for a heat flux, a conductivity) before it has a reading at all. */
  scale?: boolean;
  /** Read only over a measuring area (VirtualSensor.areaA): at a point there is no such reading. */
  area?: boolean;
  /**
   * What it is, where two kinds read the same thing under keys of their own: channels of the same
   * `meaning` are one reading, carried over when a sensor is turned from one kind into the other
   * (asSensorType). A key by itself says nothing across kinds — P is what a surface gives off, or what a
   * mass takes in.
   */
  meaning?: string;
  /**
   * How a `time` channel is worked out of the kind's other readings over a run of frames (sensorSeries):
   * every one that needs the frames around this one says so here.
   */
  derive?: ChannelDerive;
}

/** A reading made of another over time. */
export interface ChannelDerive {
  /**
   * `ddt`: how fast it changes, per second — the slope of a line through the samples about each instant.
   * `sinceStart`: how far it is from what it was in the first frame that has a reading.
   */
  op: 'ddt' | 'sinceStart';
  /**
   * The channel it is made of, by key — or, for `ddt`, several: the size of their rates together (a
   * speed, of a place's x and y).
   */
  of: string | string[];
  /** Multiplied by the factor of the kind's conversion (a calorimeter's heat capacity, m·c). */
  converted?: boolean;
}

export type SensorGroup =
  | 'difference'
  | 'gradient'
  | 'line'
  | 'region'
  | 'time'
  | 'radiation'
  | 'calibration';

/** A value a parameter is commonly given, by what has it: a material and its conductivity. */
export interface SensorPreset {
  name: string;
  value: number;
}

/** One of the numbers a sensor is set up with (VirtualSensor's own optional fields). */
export interface SensorParam {
  key:
    | 'threshold'
    | 'emissivity'
    | 'ambient'
    | 'h'
    | 'k'
    | 'massG'
    | 'specificHeat'
    | 'lengthCm'
    | 'refEmissivity'
    | 'cameraEmissivity';
  label: string;
  /** 'temp' is entered in the page's temperature unit; anything else is printed after the box. */
  unit: string;
  /** What it is when the sensor carries none; null = none (the reading that needs it waits). */
  def: number | null;
  min: number;
  max: number;
  step: number;
  help?: string;
  /**
   * The values it is commonly given, to pick one instead of typing it, under what the list is a list of
   * ("Material"). Picking one only fills the number in: the sensor keeps the number, not the name.
   */
  presets?: { label: string; options: SensorPreset[] };
}

/**
 * Thermal conductivities of what a thermal camera is usually pointed at, W/(m·K), about room temperature
 * and from the most conducting down. Round figures: a wood, a steel or a concrete is a family, and its
 * conductivity depends on which one it is. No two are the same, so a value says which material it is.
 */
export const CONDUCTIVITIES: SensorPreset[] = [
  { name: 'Copper', value: 400 },
  { name: 'Aluminum', value: 237 },
  { name: 'Brass', value: 110 },
  { name: 'Iron', value: 80 },
  { name: 'Steel', value: 50 },
  { name: 'Stainless steel', value: 15 },
  { name: 'Ice', value: 2.2 },
  { name: 'Concrete', value: 1.4 },
  { name: 'Glass', value: 1 },
  { name: 'Brick', value: 0.7 },
  { name: 'Water', value: 0.6 },
  { name: 'Acrylic', value: 0.2 },
  { name: 'Wood', value: 0.15 },
  { name: 'Paper', value: 0.05 },
  { name: 'Polystyrene foam', value: 0.03 },
];

/**
 * The kinds that are one instrument read in different ways: put on the picture, dragged and sized alike,
 * so one of them is turned into another where it stands (asSensorType). `region`: the kinds that read a
 * box. `line`: the ones that read the temperatures along a segment from A to B. `pair`: the ones that
 * read two points, A the reference.
 */
export type SensorTypeGroup = 'region' | 'line' | 'pair';

/**
 * What is made of the pixels a shape takes (instruments.ts says it of every instrument; a sensor's is
 * read by the function of that name in READINGS). `none`: nothing — a length scale reads no temperature.
 */
export type ReadingKind =
  // of a spot
  | 'thermometer'
  | 'temperature'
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

/** The readings a sensor may be (a whole profile is a thermoruler's and a thermoprotractor's). */
export type SensorReadingKind = Exclude<ReadingKind, 'profile'>;

/** The physical law laid over a reading: q = k·|∇T|; q = εσ(T⁴ − T₀⁴) + h(T − T₀); Q = m·c·ΔT. */
export type ConversionKind = 'conduction' | 'heatLoss' | 'calorimeter';

export interface SensorSpec {
  kind: SensorKind;
  name: string;
  /** What it makes of the pixels under it (READINGS), and the law laid over that (CONVERSIONS). */
  reading: SensorReadingKind;
  conversion?: ConversionKind;
  /** Its name as a "Type" menu lists it: without the word the kinds end in ("Heat Loss"). */
  typeName: string;
  /** The kinds it can be turned into in place are the others of this group; absent = none. */
  typeGroup?: SensorTypeGroup;
  /**
   * Its readings are a basic instrument's own now — a thermoruler's gradient, a thermoprotractor's
   * hottest and coldest, a heat flow arrow's gradient and flux, an area thermometer's distribution
   * (instruments.ts; 2026-12-20) — so it is no longer a kind to pick: a catalog has no card for it and
   * nothing is turned into it (isOfferedKind). One a recording carries is read and drawn as it always was.
   */
  readBy?: 'thermometer' | 'ruler' | 'protractor' | 'heatFlow';
  /**
   * It is another kind's second way of working — an edge sensor finds a front's place by the steepest
   * change where a front sensor finds it by a set temperature — so it is picked ON a sensor of that kind
   * (the two are turned into one another in place, asSensorType) and is not a kind to pick by itself.
   */
  variantOf?: SensorKind;
  geometry: SensorGeometry;
  group: SensorGroup;
  /** One line: what it measures. */
  what: string;
  /** One line: what it is for. */
  use: string;
  /** Its channels; the first is the one its label shows and the chart logs by default. */
  channels: SensorChannel[];
  params: SensorParam[];
  /** Has a "below" switch, and what the switch is called. */
  belowLabel?: string;
  /**
   * Its two points are probes, A the reference — always: more can be added (VirtualSensor.more), each
   * with a measuring area of its own, and each read against A on a channel of its own (sensorChannels).
   * The kind's last channel is the reference's own temperature.
   */
  probes?: boolean;
  /**
   * A ring that may be an ellipse (VirtualSensor.ellipse), sized each way on its own: something round
   * seen from the side is one in the picture.
   */
  oval?: boolean;
  /**
   * A ring that reads what is INSIDE it, and may be a rectangle instead of a disc (VirtualSensor.rect),
   * sized each way on its own: a strip too narrow for a disc of any size is read along its length.
   */
  rectangle?: boolean;
  /**
   * Shown with the flow at each place inside it too — a field of small arrows under the one that is
   * read — unless the sensor says not (VirtualSensor.field). They say whether the one reading stands for
   * the whole: about a hot spot they run out every way, and the needle across it means little. Either of
   * the two can be left off the picture (VirtualSensor.needle is the large one).
   */
  flowField?: boolean;
}

const P = {
  threshold: (label: string): SensorParam => ({
    key: 'threshold',
    label,
    unit: 'temp',
    def: null,
    min: -50,
    max: 600,
    step: 0.5,
  }),
  ambient: (label: string): SensorParam => ({
    key: 'ambient',
    label,
    unit: 'temp',
    def: 22,
    min: -50,
    max: 100,
    step: 0.5,
  }),
  k: {
    key: 'k',
    label: 'Thermal conductivity k',
    unit: 'W/(m·K)',
    def: null,
    min: 0.01,
    max: 500,
    step: 0.1,
    help: 'With a length scale on the picture, the gradient is also read as a heat flux, q = k·|∇T|.',
    presets: { label: 'Material', options: CONDUCTIVITIES },
  } as SensorParam,
};

export const SENSOR_SPECS: Record<SensorKind, SensorSpec> = {
  // The thermometer: at a point, or over a measuring area (its `areaA`, about the point). An area sensor
  // and a rate sensor were kinds of their own until 2026-12-18; they read the same place a thermometer
  // reads, so what they read is a thermometer's own readings now (instruments.ts retiredSensors).
  thermometer: {
    kind: 'thermometer',
    name: 'Thermometer',
    typeName: 'Thermometer',
    geometry: 'point',
    group: 'region',
    reading: 'thermometer',
    what: 'The temperature at a point, or over a rectangle, an ellipse or a ring: the mean, how uneven it is (σ), its hottest and coldest points, how its temperatures are spread (their median, the range of the middle 90%) — and how fast it changes, dT/dt.',
    use: 'How one place warms or cools: its curve against time is the first thing a recording shows. Its rate against a temperature difference is Newton’s law of cooling as a straight line.',
    channels: [
      {
        key: 'T',
        label: 'T',
        name: 'Temperature',
        quantity: 'temp',
      },
      {
        key: 'sd',
        label: 'σ',
        name: 'Standard deviation (unevenness)',
        quantity: 'dtemp',
        area: true,
      },
      {
        key: 'max',
        label: 'Tmax',
        name: 'Hottest temperature',
        quantity: 'temp',
        area: true,
      },
      {
        key: 'min',
        label: 'Tmin',
        name: 'Coldest temperature',
        quantity: 'temp',
        area: true,
      },
      {
        key: 'rate',
        label: 'dT/dt',
        name: 'Rate of temperature change',
        quantity: 'rate',
        signed: true,
        time: true,
        derive: { op: 'ddt', of: 'T' },
      },
      // How the area's temperatures are spread (a distribution sensor's two readings until 2026-12-20):
      // of the same cells the mean, σ and the two extremes are of.
      {
        key: 'median',
        label: 'T₅₀',
        name: 'Median temperature',
        quantity: 'temp',
        area: true,
      },
      {
        key: 'spread',
        label: 'ΔT₉₀',
        name: 'Range of the middle 90%',
        quantity: 'dtemp',
        area: true,
      },
    ],
    params: [],
  },
  delta: {
    kind: 'delta',
    name: 'Differential thermometer',
    typeName: 'Differential Thermometer',
    typeGroup: 'pair',
    geometry: 'pair',
    group: 'difference',
    reading: 'difference',
    what: 'How much warmer one place is than another, B − A. More can be added, each a point or an area, and each read against A, the reference.',
    use: 'What drives heat from one place to another. The camera’s own drift is the same at every probe and cancels.',
    channels: [
      {
        key: 'dT',
        label: 'ΔT',
        name: 'Temperature difference, B − A',
        quantity: 'dtemp',
        signed: true,
      },
      // What the differences are differences from: with it, every probe's own temperature is in the log.
      {
        key: 'T',
        label: 'T(A)',
        name: 'Temperature at A, the reference',
        quantity: 'temp',
      },
    ],
    params: [],
    probes: true,
  },
  gradient: {
    kind: 'gradient',
    name: 'Gradient ruler',
    typeName: 'Gradient Ruler',
    typeGroup: 'line',
    readBy: 'ruler',
    geometry: 'line',
    group: 'gradient',
    reading: 'gradient',
    conversion: 'conduction',
    what: 'The slope of the temperature along a line, dT/dx, from A to B.',
    use: 'Fourier’s law: the heat conducted is proportional to it. A slope that stops changing is a steady state.',
    channels: [
      {
        key: 'grad',
        label: 'dT/dx',
        name: 'Temperature gradient along the line',
        quantity: 'grad',
        signed: true,
      },
      {
        key: 'q',
        label: 'q',
        name: 'Conducted heat flux, k·|dT/dx|',
        quantity: 'flux',
        scale: true,
      },
    ],
    params: [P.k],
  },
  flux: {
    kind: 'flux',
    name: 'Heat flux sensor',
    typeName: 'Heat Flux',
    readBy: 'heatFlow',
    geometry: 'ring',
    group: 'gradient',
    reading: 'flow',
    conversion: 'conduction',
    what: 'Which way heat runs across a small disc or rectangle, and how steeply the temperature falls there.',
    use: 'A compass for heat: its needle points from hot to cold across the whole of it, and its size and direction are logged. Small arrows show the flow at each place inside.',
    channels: [
      {
        key: 'mag',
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
        key: 'q',
        label: 'q',
        name: 'Conducted heat flux, k·|∇T|',
        quantity: 'flux',
        scale: true,
      },
    ],
    params: [P.k],
    rectangle: true,
    flowField: true,
  },
  front: {
    kind: 'front',
    name: 'Front sensor',
    typeName: 'Front',
    typeGroup: 'line',
    geometry: 'line',
    group: 'line',
    reading: 'front',
    what: 'Where along a line a front stands, measured from A: where the temperature crosses a set value, or where it changes most sharply.',
    use: 'Follows a front as it travels: heat spreading down a rod (x grows as √t), water soaking into paper, a liquid level.',
    channels: [
      {
        key: 'pos',
        label: 'x',
        name: 'Position of the front from A',
        quantity: 'len',
      },
      {
        key: 'speed',
        label: 'v',
        name: 'Speed of the front',
        quantity: 'speed',
        signed: true,
        time: true,
        derive: { op: 'ddt', of: 'pos' },
      },
    ],
    params: [P.threshold('Front temperature')],
  },
  width: {
    kind: 'width',
    name: 'Width sensor',
    typeName: 'Width',
    typeGroup: 'line',
    geometry: 'line',
    group: 'line',
    reading: 'width',
    what: 'The width of a warm or cold spot across a line, at half its height.',
    use: 'A spot of heat widens as it diffuses: its width squared grows in proportion to time, and the slope is the diffusivity.',
    channels: [
      {
        key: 'width',
        label: 'w',
        name: 'Width at half height',
        quantity: 'len',
      },
      {
        key: 'height',
        label: 'ΔT',
        name: 'Height of the spot over its surroundings',
        quantity: 'dtemp',
        signed: true,
      },
      {
        key: 'peak',
        label: 'T',
        name: 'Temperature at the peak',
        quantity: 'temp',
      },
    ],
    params: [],
  },
  edge: {
    kind: 'edge',
    name: 'Edge sensor',
    typeName: 'Edge',
    typeGroup: 'line',
    variantOf: 'front',
    geometry: 'line',
    group: 'line',
    reading: 'edge',
    what: 'Where along a line the temperature changes most sharply, and by how much.',
    use: 'Finds a boundary with no value to set: the level of a liquid in a cup, the rim of an object, the edge of a wet patch.',
    channels: [
      {
        key: 'pos',
        label: 'x',
        name: 'Position of the edge from A',
        quantity: 'len',
      },
      {
        key: 'step',
        label: 'ΔT',
        name: 'Temperature step across the edge',
        quantity: 'dtemp',
        signed: true,
      },
      {
        key: 'speed',
        label: 'v',
        name: 'Speed of the edge',
        quantity: 'speed',
        signed: true,
        time: true,
        derive: { op: 'ddt', of: 'pos' },
      },
    ],
    params: [],
  },
  ring: {
    kind: 'ring',
    name: 'Ring sensor',
    typeName: 'Ring',
    readBy: 'protractor',
    geometry: 'ring',
    group: 'difference',
    reading: 'extremes',
    what: 'Round a circle or an ellipse: where it is hottest and where coldest, and the spread between the two.',
    use: 'Whether something round is heated evenly — a pan on a burner, a cup, a wheel — as one curve against time. Seen from the side, a rim is an ellipse.',
    channels: [
      {
        key: 'range',
        label: 'ΔT',
        name: 'Hottest − coldest round the ring',
        quantity: 'dtemp',
      },
      {
        key: 'hot',
        label: 'θ',
        name: 'Direction of the hottest point',
        quantity: 'angle',
      },
      {
        key: 'mean',
        label: 'T̄',
        name: 'Mean round the ring',
        quantity: 'temp',
      },
      {
        key: 'max',
        label: 'Tmax',
        name: 'Hottest round the ring',
        quantity: 'temp',
      },
      {
        key: 'min',
        label: 'Tmin',
        name: 'Coldest round the ring',
        quantity: 'temp',
      },
    ],
    params: [],
    oval: true,
  },
  loss: {
    kind: 'loss',
    name: 'Heat loss sensor',
    typeName: 'Heat Loss',
    typeGroup: 'region',
    geometry: 'box',
    group: 'radiation',
    reading: 'temperature',
    conversion: 'heatLoss',
    what: 'What a surface gives off to its surroundings, by radiation and by convection, per square meter.',
    use: 'The Stefan–Boltzmann law on a real surface: a window, a mug, a hand. With a scale bar it is also a power in watts.',
    channels: [
      {
        key: 'q',
        label: 'q',
        name: 'Heat given off, εσ(T⁴ − T₀⁴) + h(T − T₀)',
        quantity: 'flux',
        signed: true,
      },
      {
        key: 'P',
        label: 'P',
        name: 'Power given off by the region',
        quantity: 'power',
        signed: true,
        scale: true,
      },
      {
        key: 'T',
        label: 'T̄',
        name: 'Mean temperature of the region',
        quantity: 'temp',
        meaning: 'regionMean',
      },
    ],
    params: [
      {
        key: 'emissivity',
        label: 'Emissivity ε',
        unit: '',
        def: 0.95,
        min: 0.01,
        max: 1,
        step: 0.01,
      },
      P.ambient('Surroundings T₀'),
      {
        key: 'h',
        label: 'Convection h',
        unit: 'W/(m²·K)',
        def: 10,
        min: 0,
        max: 500,
        step: 1,
        help: 'About 5–10 in still air, 25 or more in a draft. Set 0 to read radiation alone.',
      },
    ],
  },
  isoArea: {
    kind: 'isoArea',
    name: 'Isotherm area sensor',
    typeName: 'Isotherm Area',
    typeGroup: 'region',
    geometry: 'box',
    group: 'region',
    reading: 'isotherm',
    what: 'How much of a region is hotter (or colder) than a set temperature.',
    use: 'An ice cube shrinking, a wet patch drying, a heated zone growing: an area against time.',
    channels: [
      {
        key: 'frac',
        label: 'A',
        name: 'Share of the region past the temperature',
        quantity: 'percent',
      },
      {
        key: 'area',
        label: 'A',
        name: 'Area past the temperature',
        // (Not `scale`: without a scale bar it reads in pixels² — it has a reading all the same.)
        quantity: 'area',
      },
    ],
    params: [P.threshold('Temperature')],
    belowLabel: 'Count what is colder',
  },
  hotSpot: {
    kind: 'hotSpot',
    name: 'Hot-spot tracker',
    typeName: 'Hot-spot Tracker',
    typeGroup: 'region',
    geometry: 'box',
    group: 'region',
    reading: 'hotSpot',
    what: 'The hottest (or coldest) spot of a region: its temperature, and where it is.',
    use: 'Follows something that moves — a plume, a droplet, a front — and logs its path and its speed.',
    channels: [
      {
        key: 'T',
        label: 'T',
        name: 'Temperature of the spot',
        quantity: 'temp',
      },
      {
        key: 'x',
        label: 'x',
        name: 'Position, to the right of the center',
        quantity: 'len',
        signed: true,
      },
      {
        key: 'y',
        label: 'y',
        name: 'Position, above the center',
        quantity: 'len',
        signed: true,
      },
      {
        key: 'speed',
        label: 'v',
        name: 'Speed of the spot',
        quantity: 'speed',
        time: true,
        derive: { op: 'ddt', of: ['x', 'y'] },
      },
    ],
    params: [],
    belowLabel: 'Follow the coldest point',
  },
  calorimeter: {
    kind: 'calorimeter',
    name: 'Calorimeter sensor',
    typeName: 'Calorimeter',
    typeGroup: 'region',
    geometry: 'box',
    group: 'time',
    reading: 'temperature',
    conversion: 'calorimeter',
    what: 'The heat a known mass has taken in since the start, Q = m·c·ΔT, and the power, m·c·dT/dt.',
    use: 'Energy from a temperature curve: the power of a heater, the heat a reaction gives off, the heat of melting.',
    channels: [
      {
        key: 'Q',
        label: 'Q',
        name: 'Heat taken in since the first frame',
        quantity: 'energy',
        signed: true,
        time: true,
        derive: { op: 'sinceStart', of: 'T', converted: true },
      },
      {
        key: 'P',
        label: 'P',
        name: 'Power, m·c·dT/dt',
        quantity: 'power',
        signed: true,
        time: true,
        derive: { op: 'ddt', of: 'T', converted: true },
      },
      {
        key: 'T',
        label: 'T̄',
        name: 'Mean temperature of the region',
        quantity: 'temp',
        meaning: 'regionMean',
      },
    ],
    params: [
      {
        key: 'massG',
        label: 'Mass',
        unit: 'g',
        def: 100,
        min: 0.01,
        max: 100000,
        step: 1,
      },
      {
        key: 'specificHeat',
        label: 'Specific heat c',
        unit: 'J/(g·K)',
        def: 4.18,
        min: 0.01,
        max: 20,
        step: 0.01,
        help: 'Water 4.18, ice 2.1, aluminum 0.90, copper 0.39, glass 0.84.',
      },
    ],
  },
  spread: {
    kind: 'spread',
    name: 'Distribution sensor',
    typeName: 'Distribution',
    typeGroup: 'region',
    readBy: 'thermometer',
    geometry: 'box',
    group: 'region',
    reading: 'distribution',
    what: 'How a region’s temperatures are spread: their median, and the range the middle 90% span.',
    use: 'Draws the region’s histogram on the picture. Two peaks are two materials, or a phase change under way.',
    channels: [
      {
        key: 'spread',
        // (Not "ΔT": that is a difference between two places, which this is not.)
        label: 'ΔT₉₀',
        name: 'Range of the middle 90%',
        quantity: 'dtemp',
      },
      {
        key: 'median',
        label: 'T₅₀',
        name: 'Median temperature',
        quantity: 'temp',
      },
    ],
    params: [],
  },
  emissivity: {
    kind: 'emissivity',
    name: 'Emissivity sensor',
    typeName: 'Emissivity',
    typeGroup: 'pair',
    geometry: 'pair',
    group: 'radiation',
    reading: 'emissivity',
    what: 'The emissivity of a surface (B), from a patch of known emissivity beside it (A) at the same temperature.',
    use: 'Put tape or paint on the object, A on it and B on the bare surface. An estimate: it needs the object well above or below the room.',
    channels: [
      { key: 'eps', label: 'ε', name: 'Emissivity at B', quantity: 'ratio' },
    ],
    params: [
      {
        key: 'refEmissivity',
        label: 'Emissivity of the reference (A)',
        unit: '',
        def: 0.95,
        min: 0.05,
        max: 1,
        step: 0.01,
      },
      {
        key: 'cameraEmissivity',
        label: 'Emissivity the camera was set to',
        unit: '',
        def: 0.95,
        min: 0.05,
        max: 1,
        step: 0.01,
      },
      P.ambient('Reflected temperature'),
    ],
  },
  scale: {
    kind: 'scale',
    name: 'Length scale',
    typeName: 'Length Scale',
    geometry: 'line',
    group: 'calibration',
    reading: 'none',
    what: 'A known length on the picture: lay it along something you have measured, and say how long that is.',
    use: 'With it, every sensor reads in centimeters: a gradient in °C/cm, an area in cm², a speed in cm/s, a flux in W/m².',
    channels: [],
    params: [
      {
        key: 'lengthCm',
        label: 'Its real length',
        unit: 'cm',
        def: 10,
        min: 0.01,
        max: 100000,
        step: 0.1,
      },
    ],
  },
};

/** The kinds a list of sensors keeps, in the order the library lists them. */
export const SENSOR_KINDS: SensorKind[] = [
  'delta',
  'ring',
  'gradient',
  'flux',
  'front',
  'edge',
  'width',
  'spread',
  'isoArea',
  'hotSpot',
  'calorimeter',
  'loss',
  'emissivity',
  'scale',
];

export const SENSOR_GROUPS: { group: SensorGroup; title: string }[] = [
  { group: 'difference', title: 'Differences' },
  { group: 'gradient', title: 'Gradients and heat flow' },
  { group: 'line', title: 'Along a line' },
  { group: 'region', title: 'Over a region' },
  { group: 'time', title: 'Over time' },
  { group: 'radiation', title: 'Radiation' },
  { group: 'calibration', title: 'Calibration' },
];

export const isSensorKind = (v: unknown): v is SensorKind =>
  typeof v === 'string' && SENSOR_KINDS.includes(v as SensorKind);

/**
 * Whether a kind is one to pick — in a catalog, or as the type another sensor is turned into: not one
 * whose readings a basic instrument takes now (SensorSpec.readBy), nor one that is another kind's second
 * way of working (SensorSpec.variantOf). Every kind is still read, drawn and kept.
 */
export const isOfferedKind = (kind: SensorKind): boolean =>
  !SENSOR_SPECS[kind].readBy && !SENSOR_SPECS[kind].variantOf;

/** The kind a sensor is listed under: a second way of working goes by the kind it is one of. */
export const listedKind = (kind: SensorKind): SensorKind =>
  SENSOR_SPECS[kind].variantOf ?? kind;

/** The ways of working a kind has: itself, then the kinds that are its other ways. Itself alone for most. */
export const kindVariants = (kind: SensorKind): SensorKind[] => [
  kind,
  ...SENSOR_KINDS.filter(k => SENSOR_SPECS[k].variantOf === kind),
];

/**
 * The kinds a list of sensors once kept and keeps no longer: an area sensor and a rate sensor are a
 * thermometer's readings (2026-12-18). An entry of one is not a sensor (cleanSensor) and is not carried
 * as one of a later version's either (unknownSensors): whoever reads the list makes the thermometer it
 * is (instruments.ts retiredSensors) and writes the list without it.
 */
export const RETIRED_SENSOR_KINDS: readonly string[] = ['rate', 'area'];

/** A sensor's parameter: the one it carries, else the kind's default (null where there is none). */
export function sensorParam(
  sensor: VirtualSensor,
  key: SensorParam['key'],
): number | null {
  const own = sensor[key];
  if (typeof own === 'number' && Number.isFinite(own)) return own;
  return SENSOR_SPECS[sensor.kind].params.find(p => p.key === key)?.def ?? null;
}

/** The most probes one sensor carries, A and B among them. */
export const MAX_PROBES = 6;
/** Which of a sensor's probes the others are read against, by its place among them: A, always. */
export const REFERENCE_PROBE = 0;
/** A probe's letter, by its place among the sensor's probes: A, B, C, … */
export const probeLetter = (index: number) => 'ABCDEFGH'[index] ?? '?';

/**
 * The channel a probe's difference from the reference is on, by the probe's place among the sensor's
 * probes: B's is the one a sensor of two probes has.
 */
const probeChannelKey = (index: number) =>
  index === 1 ? 'dT' : `dT${index + 1}`;

/**
 * A sensor's probes, A — the reference — first and B second: its two points with their areas, then the
 * ones added after. Empty for a kind that has none.
 */
export function sensorProbes(
  sensor: Pick<
    VirtualSensor,
    'kind' | 'x1' | 'y1' | 'x2' | 'y2' | 'areaA' | 'areaB' | 'more'
  >,
): SensorProbe[] {
  if (!SENSOR_SPECS[sensor.kind].probes) return [];
  const probe = (x: number, y: number, area?: ProbeArea): SensorProbe =>
    area ? { x, y, area } : { x, y };
  return [
    probe(sensor.x1, sensor.y1, sensor.areaA),
    probe(sensor.x2, sensor.y2, sensor.areaB),
    ...(sensor.more ?? []).slice(0, MAX_PROBES - 2),
  ];
}

/** The sensor with these probes in place of its own (at least A and B; what is past MAX_PROBES is dropped). */
export function withSensorProbes<T extends VirtualSensor>(
  sensor: T,
  probes: SensorProbe[],
): T {
  if (probes.length < 2) return sensor;
  const [a, b, ...rest] = probes;
  const out: T = { ...sensor, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  if (a.area) out.areaA = a.area;
  else delete out.areaA;
  if (b.area) out.areaB = b.area;
  else delete out.areaB;
  if (rest.length) out.more = rest.slice(0, MAX_PROBES - 2);
  else delete out.more;
  return out;
}

/**
 * A sensor's channels: its kind's — without those read only over a measuring area, where it has none (a
 * thermometer at a point) — or, for one that carries more probes than two, a difference for each probe
 * but the reference, named by the letters ("B−A", "C−A"), and then the reference's own temperature.
 */
export function sensorChannels(
  sensor: Pick<VirtualSensor, 'kind' | 'more'> &
    Partial<Pick<VirtualSensor, 'areaA'>>,
): SensorChannel[] {
  const spec = SENSOR_SPECS[sensor.kind];
  const extra = spec.probes
    ? Math.min(MAX_PROBES - 2, sensor.more?.length ?? 0)
    : 0;
  if (!extra)
    return sensor.areaA || !spec.channels.some(c => c.area)
      ? spec.channels
      : spec.channels.filter(c => !c.area);
  const ref = probeLetter(REFERENCE_PROBE);
  const out: SensorChannel[] = [];
  for (let index = 0; index < extra + 2; index++) {
    if (index === REFERENCE_PROBE) continue;
    const letter = probeLetter(index);
    out.push({
      key: probeChannelKey(index),
      label: `${letter}−${ref}`,
      name: `Temperature difference, ${letter} − ${ref}`,
      quantity: 'dtemp',
      signed: true,
    });
  }
  return [...out, ...spec.channels.filter(c => c.quantity !== 'dtemp')];
}

/**
 * The channels a sensor draws on the chart when nothing says which: its first — or, for a sensor of
 * probes, every probe's difference (the reference's own temperature is in the table, not on the chart,
 * unless it is picked).
 */
function defaultLogged(sensor: VirtualSensor): SensorChannel[] {
  const all = sensorChannels(sensor);
  if (!all.length) return [];
  return SENSOR_SPECS[sensor.kind].probes
    ? all.filter(c => c.quantity === 'dtemp')
    : [all[0]];
}

/**
 * The channels a sensor draws on the chart: the ones picked (VirtualSensor.log) — none, where the list is
 * there and empty — else its default (the first; for a sensor of probes, every probe's difference). A
 * list that names nothing the sensor reads is no list.
 */
export function loggedChannels(sensor: VirtualSensor): SensorChannel[] {
  const all = sensorChannels(sensor);
  if (!all.length) return [];
  if (Array.isArray(sensor.log)) {
    const picked = all.filter(c => sensor.log!.includes(c.key));
    if (picked.length || sensor.log.length === 0) return picked;
  }
  return defaultLogged(sensor);
}

/**
 * The channel a sensor's label shows: the one picked for it (VirtualSensor.primary); else — a sensor
 * from before the label had a pick of its own — the first of those it logs; else the kind's first, the
 * one it is named for. Null for a kind that reads nothing (a length scale).
 */
export function primaryChannel(sensor: VirtualSensor): SensorChannel | null {
  const all = sensorChannels(sensor);
  if (!all.length) return null;
  const picked = all.find(c => c.key === sensor.primary);
  if (picked) return picked;
  return loggedChannels(sensor)[0] ?? all[0];
}

/** The sensor with this channel as the one its label shows. What the chart draws stays as it is. */
export function withPrimary<T extends VirtualSensor>(
  sensor: T,
  key: string,
): T {
  if (!sensorChannels(sensor).some(c => c.key === key)) return sensor;
  return { ...sensor, primary: key };
}

/**
 * The sensor with one channel switched on or off on the chart. Its label stays on the reading it shows:
 * the two are picked apart, so where the label had no pick of its own — it followed this list — the one
 * it shows now is written down first.
 */
export function withLogged<T extends VirtualSensor>(
  sensor: T,
  key: string,
  on: boolean,
): T {
  const all = sensorChannels(sensor);
  if (!all.some(c => c.key === key)) return sensor;
  const now = loggedChannels(sensor).map(c => c.key);
  const log = all
    .map(c => c.key)
    .filter(k => (k === key ? on : now.includes(k)));
  const out: T = { ...sensor, log };
  // (A sensor of probes has no one reading on its label: each probe writes its own.)
  const shown = SENSOR_SPECS[sensor.kind].probes
    ? null
    : primaryChannel(sensor);
  if (shown && out.primary == null) out.primary = shown.key;
  return out;
}

// ---- Documents ----------------------------------------------------------------------------------------

const num = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);
const OPTIONAL_NUMBERS: SensorParam['key'][] = [
  'threshold',
  'emissivity',
  'ambient',
  'h',
  'k',
  'massG',
  'specificHeat',
  'lengthCm',
  'refEmissivity',
  'cameraEmissivity',
];

function cleanArea(raw: unknown): ProbeArea | null {
  const a = raw as Partial<ProbeArea> | null | undefined;
  if (!a || (a.shape !== 'rect' && a.shape !== 'ellipse' && a.shape !== 'ring'))
    return null;
  if (!num(a.w) || !num(a.h) || a.w <= 0 || a.h <= 0) return null;
  const out: ProbeArea = {
    shape: a.shape,
    w: Math.min(1, a.w),
    h: Math.min(1, a.h),
  };
  if (a.shape === 'ring' && num(a.inner)) out.inner = ringInner(a.inner);
  return out;
}

/**
 * A sensor as a document keeps it, rebuilt field by field: nothing rides along, nothing is undefined
 * (Firestore refuses that), and what says only the default is left off. Null for anything that is not
 * a whole sensor — a document is not validated on the way in.
 */
export function cleanSensor(raw: unknown): VirtualSensor | null {
  const s = raw as Partial<VirtualSensor> | null | undefined;
  if (!s || typeof s.id !== 'string' || !s.id || !isSensorKind(s.kind))
    return null;
  if (!num(s.x1) || !num(s.y1) || !num(s.x2) || !num(s.y2)) return null;
  const out: VirtualSensor = {
    id: s.id,
    kind: s.kind,
    x1: s.x1,
    y1: s.y1,
    x2: s.x2,
    y2: s.y2,
  };
  if (typeof s.name === 'string' && s.name.trim()) out.name = s.name.trim();
  if (num(s.colorIndex) && Number.isInteger(s.colorIndex) && s.colorIndex >= 0)
    out.colorIndex = s.colorIndex;
  if (s.ellipse === true) out.ellipse = true;
  if (s.rect === true && SENSOR_SPECS[s.kind].rectangle) out.rect = true;
  if (s.field === false && SENSOR_SPECS[s.kind].flowField) out.field = false;
  // (Not both: a compass with no arrow at all says nothing on the picture. Its needle is then drawn.)
  if (s.needle === false && s.field !== false && SENSOR_SPECS[s.kind].flowField)
    out.needle = false;
  if (s.below === true) out.below = true;
  if (SENSOR_SPECS[s.kind].probes) {
    const areaA = cleanArea(s.areaA);
    if (areaA) out.areaA = areaA;
    const areaB = cleanArea(s.areaB);
    if (areaB) out.areaB = areaB;
    const more: SensorProbe[] = [];
    for (const item of Array.isArray(s.more) ? s.more : []) {
      const p = item as Partial<SensorProbe> | null | undefined;
      if (!p || !num(p.x) || !num(p.y)) continue;
      const probe: SensorProbe = {
        x: Math.min(1, Math.max(0, p.x)),
        y: Math.min(1, Math.max(0, p.y)),
      };
      const area = cleanArea(p.area);
      if (area) probe.area = area;
      more.push(probe);
      if (more.length >= MAX_PROBES - 2) break;
    }
    if (more.length) out.more = more;
  }
  for (const key of OPTIONAL_NUMBERS) {
    const v = s[key];
    if (num(v)) out[key] = v;
  }
  const keys = sensorChannels(out).map(c => c.key);
  if (Array.isArray(s.log)) {
    const log = s.log.filter(
      (k): k is string => typeof k === 'string' && keys.includes(k),
    );
    // (An empty list is kept: none of its readings on the chart. One that names nothing it reads is not.)
    if (log.length || s.log.length === 0) out.log = log;
  }
  if (typeof s.primary === 'string' && keys.includes(s.primary))
    out.primary = s.primary;
  return out;
}

/** The sensors of a document's list, the broken ones left out. */
export function cleanSensors(raw: unknown): VirtualSensor[] {
  if (!Array.isArray(raw)) return [];
  const out: VirtualSensor[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const s = cleanSensor(item);
    if (s && !seen.has(s.id)) {
      seen.add(s.id);
      out.push(s);
    }
  }
  return out;
}

/**
 * What a document's list holds that this version does not know: the entries of a kind that is none of
 * SENSOR_KINDS — a sensor a later version put there — as they are. cleanSensors leaves them out, so they
 * are neither drawn nor read; they are not this version's to drop either, and a list written back carries
 * them (sensorsToKeep). A broken entry of a kind that IS known is not one of them: it is left out for good.
 */
export function unknownSensors(raw: unknown): unknown[] {
  if (!Array.isArray(raw)) return [];
  const out: unknown[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const s = item as { id?: unknown; kind?: unknown } | null | undefined;
    if (!s || typeof s !== 'object') continue;
    if (typeof s.id !== 'string' || !s.id || seen.has(s.id)) continue;
    if (typeof s.kind !== 'string' || !s.kind || isSensorKind(s.kind)) continue;
    // (A kind this version has retired is not a later version's: it is read as what it became.)
    if (RETIRED_SENSOR_KINDS.includes(s.kind)) continue;
    seen.add(s.id);
    out.push(item);
  }
  return out;
}

/**
 * The list a document keeps when `sensors` is what this version makes of it: those, then what the list
 * it was read from (`raw`) held of kinds unknown here, untouched — unless one of `sensors` now has its id.
 */
export function sensorsToKeep(
  sensors: readonly VirtualSensor[],
  raw: unknown,
): unknown[] {
  const ids = new Set(sensors.map(s => s.id));
  return [
    ...sensors,
    ...unknownSensors(raw).filter(u => !ids.has((u as { id: string }).id)),
  ];
}

// ---- Types --------------------------------------------------------------------------------------------
// Some kinds are one instrument read in different ways — every kind that reads a box is put on the
// picture, dragged and sized the same way, and they differ in what they make of the pixels inside. One of
// them is turned into another where it stands, without being drawn again. A library still has a card for
// each: they are instruments to pick from. Which kinds go together is SensorSpec.typeGroup.

/** The kinds a sensor of `kind` can be (itself among them), in the library's order; empty = only itself. */
export function sensorTypes(kind: SensorKind): SensorKind[] {
  const group = SENSOR_SPECS[kind].typeGroup;
  return group
    ? SENSOR_KINDS.filter(k => SENSOR_SPECS[k].typeGroup === group)
    : [];
}

/**
 * The kinds THIS sensor can be: its kind's types — none for a sensor of probes that carries more than its
 * two, which is no pair any longer.
 */
export function sensorTypesOf(
  sensor: Pick<VirtualSensor, 'kind' | 'more'>,
): SensorKind[] {
  if (SENSOR_SPECS[sensor.kind].probes && sensor.more?.length) return [];
  return sensorTypes(sensor.kind);
}

/**
 * The types a "Type" menu lists for THIS sensor: those it can be (sensorTypesOf) that are kinds to pick —
 * and its own, whatever it is, so a sensor of a kind no longer offered still reads as what it is. A
 * second way of working stands for its kind in the list (an edge sensor is the list's front sensor), so
 * the kind itself is not listed beside it. Fewer than two: nothing to choose between.
 */
export function offeredTypesOf(
  sensor: Pick<VirtualSensor, 'kind' | 'more'>,
): SensorKind[] {
  const own = sensor.kind;
  return sensorTypesOf(sensor).filter(
    k => k === own || (isOfferedKind(k) && k !== listedKind(own)),
  );
}

/** A region sensor: one that reads a box, or the ellipse that fills it. */
export const isRegionKind = (kind: SensorKind) =>
  SENSOR_SPECS[kind].typeGroup === 'region';

/** The types a region sensor can be, in the library's order. */
export const REGION_KINDS: SensorKind[] = SENSOR_KINDS.filter(isRegionKind);

/** A kind as a "Type" menu names it ("Heat Loss"). */
export const sensorTypeName = (kind: SensorKind) => SENSOR_SPECS[kind].typeName;

/**
 * A sensor read as another type of its group: the same place and shape under the same name and in the
 * same color, and everything it was set up with kept (a mass typed in for a calorimeter is there when it
 * is one again). Its label goes to the new type's first reading. On the chart, a reading that the new
 * type takes too (SensorChannel.meaning: a region's mean temperature) stays; one it does not is replaced
 * by the new type's first — a key means something else from one type to the next (P is what a surface
 * gives off, or what a mass takes in), so no reading is carried by its key. A type that counts past a
 * temperature and has none yet takes the middle of what is under it in `frame`, as a new one does. The
 * sensor itself where `kind` is not one of its types, or it is that type already.
 */
export function asSensorType<T extends VirtualSensor>(
  sensor: T,
  kind: SensorKind,
  frame?: SensorFrame | null,
): T {
  if (sensor.kind === kind || !sensorTypesOf(sensor).includes(kind))
    return sensor;
  const next: T = { ...sensor, kind };
  delete next.primary;
  delete next.log;
  // (Measuring areas are a sensor of probes' own: a type without probes reads the two points.)
  if (!SENSOR_SPECS[kind].probes) {
    delete next.areaA;
    delete next.areaB;
  }
  if (Array.isArray(sensor.log)) {
    const to = SENSOR_SPECS[kind].channels;
    const was = loggedChannels(sensor);
    const kept = was
      .map(c => (c.meaning ? to.find(t => t.meaning === c.meaning) : undefined))
      .filter((c): c is SensorChannel => !!c);
    // What could not be carried is the new type's first reading; nothing drawn stays nothing drawn.
    const keys = new Set(kept.map(c => c.key));
    if (kept.length < was.length && to.length) keys.add(to[0].key);
    next.log = to.filter(c => keys.has(c.key)).map(c => c.key);
  }
  if (
    frame &&
    next.threshold == null &&
    SENSOR_SPECS[kind].params.some(p => p.key === 'threshold')
  ) {
    const threshold = defaultThreshold(next, frame);
    if (threshold != null) next.threshold = threshold;
  }
  return next;
}

// ---- Geometry -----------------------------------------------------------------------------------------

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number) => clamp(v, 0, 1);

/**
 * A new sensor's two points, at (cx, cy) px of a view `w` × `h` px: sized from the view's shorter side so
 * a ring is a circle and a box a square on the picture, and nudged inside it.
 */
export function newSensorPoints(
  kind: SensorKind,
  cx: number,
  cy: number,
  w: number,
  h: number,
): { x1: number; y1: number; x2: number; y2: number } {
  const short = Math.min(w, h);
  const geometry = SENSOR_SPECS[kind].geometry;
  const half =
    geometry === 'ring'
      ? 0.1 * short
      : geometry === 'box'
      ? 0.12 * short
      : 0.2 * short;
  const x = clamp(cx, half, Math.max(half, w - half));
  const y = clamp(cy, half, Math.max(half, h - half));
  const fx = (v: number) => clamp01(v / w);
  const fy = (v: number) => clamp01(v / h);
  switch (geometry) {
    case 'point':
      return { x1: fx(x), y1: fy(y), x2: fx(x), y2: fy(y) };
    case 'ring':
      return { x1: fx(x), y1: fy(y), x2: fx(x + half), y2: fy(y) };
    case 'box':
      return {
        x1: fx(x - half),
        y1: fy(y - half),
        x2: fx(x + half),
        y2: fy(y + half),
      };
    default:
      // A pair and a line lie across.
      return { x1: fx(x - half), y1: fy(y), x2: fx(x + half), y2: fy(y) };
  }
}

/** The sensor moved by (dx, dy) of the picture, stopped where any of its points would leave it. */
export function moveSensor<
  T extends {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    more?: SensorProbe[];
  },
>(s: T, dx: number, dy: number): T {
  const xs = [s.x1, s.x2, ...(s.more ?? []).map(p => p.x)];
  const ys = [s.y1, s.y2, ...(s.more ?? []).map(p => p.y)];
  const mx = clamp(dx, -Math.min(...xs), 1 - Math.max(...xs));
  const my = clamp(dy, -Math.min(...ys), 1 - Math.max(...ys));
  const out = {
    ...s,
    x1: s.x1 + mx,
    y1: s.y1 + my,
    x2: s.x2 + mx,
    y2: s.y2 + my,
  };
  if (s.more?.length)
    out.more = s.more.map(p => ({ ...p, x: p.x + mx, y: p.y + my }));
  return out;
}

/**
 * One of the sensor's two points dragged to (fx, fy) of the picture, in a view `w` × `h` px: kept on the
 * picture, and at least `minPx` of the view from the other point, so a line stays a line and a box a box
 * (a box is kept that far apart both ways). A point sensor's two points move as one. A ring's rim is also
 * kept short of the nearest edge of the picture, so all of the circle is read.
 */
export function dragSensorPoint<
  T extends {
    kind: SensorKind;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  },
>(
  s: T,
  which: 1 | 2,
  fx: number,
  fy: number,
  w: number,
  h: number,
  minPx: number,
): T {
  const geometry = SENSOR_SPECS[s.kind].geometry;
  const x = clamp01(fx);
  const y = clamp01(fy);
  if (geometry === 'point') return { ...s, x1: x, y1: y, x2: x, y2: y };
  // A ring's centre dragged: the ring goes with it, its radius kept.
  if (geometry === 'ring' && which === 1)
    return moveSensor(s, x - s.x1, y - s.y1);
  const ox = which === 1 ? s.x2 : s.x1;
  const oy = which === 1 ? s.y2 : s.y1;
  let nx = x;
  let ny = y;
  if (geometry === 'box') {
    // Kept apart both ways; where the picture's edge is in the way, on the other side of the fixed corner.
    const apart = (v: number, o: number, gap: number) => {
      if (Math.abs(v - o) >= gap) return v;
      const out = v >= o ? o + gap : o - gap;
      return out >= 0 && out <= 1 ? out : v >= o ? o - gap : o + gap;
    };
    nx = clamp01(apart(nx, ox, minPx / w));
    ny = clamp01(apart(ny, oy, minPx / h));
  } else {
    let dx = (nx - ox) * w;
    let dy = (ny - oy) * h;
    let len = Math.hypot(dx, dy);
    if (len < 1e-6) {
      dx = 1;
      dy = 0;
      len = 1;
    }
    if (geometry === 'ring') {
      // The rim: no further out than the nearest edge of the picture is from the centre.
      const room = Math.min(ox * w, (1 - ox) * w, oy * h, (1 - oy) * h);
      const want = Math.max(Math.min(minPx, room), Math.min(len, room));
      nx = ox + ((dx / len) * want) / w;
      ny = oy + ((dy / len) * want) / h;
    } else if (len < minPx) {
      nx = clamp01(ox + ((dx / len) * minPx) / w);
      ny = clamp01(oy + ((dy / len) * minPx) / h);
      // Pushed against the picture's edge: take the room on the other side.
      if (Math.hypot((nx - ox) * w, (ny - oy) * h) < minPx - 0.5) {
        nx = clamp01(ox - ((dx / len) * minPx) / w);
        ny = clamp01(oy - ((dy / len) * minPx) / h);
      }
    }
  }
  return which === 1 ? { ...s, x1: nx, y1: ny } : { ...s, x2: nx, y2: ny };
}

/**
 * A ring's two radii, along the picture's width and its height, in px of a view `w` × `h` (or in pixels
 * of the thermal frame, given its size): a circle's own radius both ways, an ellipse's two half-axes, a
 * rectangle's two half-sides.
 */
export function ringRadii(
  s: {
    kind: SensorKind;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    ellipse?: boolean;
    rect?: boolean;
  },
  w: number,
  h: number,
): { rx: number; ry: number } {
  const spec = SENSOR_SPECS[s.kind];
  if ((s.ellipse && spec.oval) || (s.rect && spec.rectangle))
    return { rx: Math.abs(s.x2 - s.x1) * w, ry: Math.abs(s.y2 - s.y1) * h };
  const r = sensorLengthPx(s, w, h);
  return { rx: r, ry: r };
}

/**
 * A ring sized by a handle on the box about it, in a view `w` × `h` px: `sideX` and `sideY` say which
 * side of the centre the handle is on each way (a corner is on a side both ways; 0 = not that way), and
 * (fx, fy) is where it is dragged to.
 *
 * A ring that reads what is inside it (SensorSpec.rectangle) is a region, and sized as one: the corner —
 * or the side — OPPOSITE the handle stays where it is, the box is stretched between the two, and the
 * centre goes with them (user, 2026-12-16; as a heat flow arrow's region is — probeShapes resizeFlow). A
 * rectangle (VirtualSensor.rect) is sized each way on its own. A disc stays one: the square about it is
 * stretched along its diagonal, by the pointer's part along it, and its rim point keeps its direction.
 * Neither half-side goes under `minPx`, and the box does not leave the picture.
 *
 * Any other ring is round something, and its centre stays where it is. Each radius is kept as a dragged
 * rim is (dragSensorPoint): no smaller than `minPx`, and short of the nearest edge of the picture. One
 * that may be an ellipse (SensorSpec.oval) is sized each way on its own, the handle following the
 * pointer — and is a circle again where its two radii come within `snapPx` of each other, so a circle is
 * not lost by sizing it. Any other stays a circle: its radius is how far out the handle has gone its own
 * way, and its rim point keeps its direction.
 */
export function resizeSensorRing<
  T extends {
    kind: SensorKind;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    ellipse?: boolean;
    rect?: boolean;
  },
>(
  s: T,
  sideX: number,
  sideY: number,
  fx: number,
  fy: number,
  w: number,
  h: number,
  minPx: number,
  snapPx = 0,
): T {
  const sides = sideX * sideX + sideY * sideY;
  if (!sides || w <= 0 || h <= 0) return s;
  const roomX = Math.min(s.x1 * w, (1 - s.x1) * w);
  const roomY = Math.min(s.y1 * h, (1 - s.y1) * h);
  const kept = (want: number, room: number) =>
    Math.max(Math.min(minPx, room), Math.min(want, room));
  const spec = SENSOR_SPECS[s.kind];
  if (spec.rectangle) {
    const now = ringRadii(s, w, h);
    const cx = s.x1 * w;
    const cy = s.y1 * h;
    // The far side each way — the anchor — and how far the picture reaches from it toward the handle.
    // (A way the handle is not on: the centre stays, and the room is what there is about it.)
    const ax = cx - sideX * now.rx;
    const ay = cy - sideY * now.ry;
    const spanX = sideX ? (sideX > 0 ? w - ax : ax) : 2 * Math.min(cx, w - cx);
    const spanY = sideY ? (sideY > 0 ? h - ay : ay) : 2 * Math.min(cy, h - cy);
    const half = (want: number, span: number) =>
      Math.max(0.5, Math.min(minPx, span / 2), Math.min(want / 2, span / 2));
    if (s.rect) {
      const rx = sideX ? half(sideX * (fx * w - ax), spanX) : now.rx;
      const ry = sideY ? half(sideY * (fy * h - ay), spanY) : now.ry;
      const x = sideX ? ax + sideX * rx : cx;
      const y = sideY ? ay + sideY * ry : cy;
      return {
        ...s,
        x1: clamp01(x / w),
        y1: clamp01(y / h),
        x2: clamp01((x + rx) / w),
        y2: clamp01((y + ry) / h),
      };
    }
    const want = (sideX * (fx * w - ax) + sideY * (fy * h - ay)) / sides;
    const r = half(want, Math.min(spanX, spanY));
    const x = sideX ? ax + sideX * r : cx;
    const y = sideY ? ay + sideY * r : cy;
    const dx = (s.x2 - s.x1) * w;
    const dy = (s.y2 - s.y1) * h;
    const len = Math.hypot(dx, dy);
    const ux = len > 1e-6 ? dx / len : 1;
    const uy = len > 1e-6 ? dy / len : 0;
    return {
      ...s,
      x1: clamp01(x / w),
      y1: clamp01(y / h),
      x2: clamp01((x + ux * r) / w),
      y2: clamp01((y + uy * r) / h),
    };
  }
  if (spec.oval) {
    const now = ringRadii(s, w, h);
    let rx = sideX ? kept(sideX * (fx - s.x1) * w, roomX) : now.rx;
    let ry = sideY ? kept(sideY * (fy - s.y1) * h, roomY) : now.ry;
    if (Math.abs(rx - ry) <= snapPx) {
      // A circle: of the radius between the two, where the picture has the room for it.
      const r = kept((rx + ry) / 2, Math.min(roomX, roomY));
      rx = r;
      ry = r;
    }
    return { ...s, ellipse: true, x2: s.x1 + rx / w, y2: s.y1 + ry / h };
  }
  const want = (sideX * (fx - s.x1) * w + sideY * (fy - s.y1) * h) / sides;
  const r = kept(want, Math.min(roomX, roomY));
  const dx = (s.x2 - s.x1) * w;
  const dy = (s.y2 - s.y1) * h;
  const len = Math.hypot(dx, dy);
  const ux = len > 1e-6 ? dx / len : 1;
  const uy = len > 1e-6 ? dy / len : 0;
  return { ...s, x2: s.x1 + (ux * r) / w, y2: s.y1 + (uy * r) / h };
}

/**
 * A ring given another outline, in a view `w` × `h` px, its centre staying. One that may be a rectangle
 * (SensorSpec.rectangle) made one, or a circle again: the rectangle is the square about the circle, the
 * circle the largest the rectangle holds. One that may be an ellipse (SensorSpec.oval) made one, or a
 * circle again: the ellipse is the circle flattened to RING_OVAL of its height — so that it is seen to be
 * one, and sized each way from there — the circle the largest the ellipse holds. The sensor itself for
 * any other kind, an outline its kind does not take, or where it already is that shape.
 */
export function shapeSensorRing<T extends VirtualSensor>(
  sensor: T,
  shape: 'circle' | 'rect' | 'ellipse',
  w: number,
  h: number,
): T {
  const spec = SENSOR_SPECS[sensor.kind];
  if (w <= 0 || h <= 0) return sensor;
  const flag = spec.rectangle ? 'rect' : spec.oval ? 'ellipse' : null;
  if (!flag || (shape !== 'circle' && shape !== flag)) return sensor;
  if ((shape === flag) === !!sensor[flag]) return sensor;
  const now = ringRadii(sensor, w, h);
  const r = Math.min(now.rx, now.ry);
  // The second point on the side of the centre the picture has the room on.
  const side = (from: number, by: number) =>
    clamp01(from + by <= 1 ? from + by : from - by);
  const out: T = { ...sensor };
  if (shape === 'circle') {
    delete out[flag];
    out.x2 = side(sensor.x1, r / w);
    out.y2 = sensor.y1;
  } else {
    out[flag] = true;
    const flat = flag === 'ellipse' ? RING_OVAL : 1;
    out.x2 = side(sensor.x1, now.rx / w);
    out.y2 = side(sensor.y1, (now.ry * flat) / h);
  }
  return out;
}

/** How tall a ring made an ellipse from a circle is, as a part of how wide: plainly not a circle. */
const RING_OVAL = 0.6;

// ---- Probes -------------------------------------------------------------------------------------------

/** The size a measuring area starts at, as a part of the picture each way (a thermometer's own). */
const DEFAULT_PROBE_AREA = 0.15;

/**
 * `to` put where `from` is — its points, its further probes and their areas — and nothing else of it
 * changed: what a drag hands back, laid on the sensor as it is by then.
 */
export function placedAs<T extends VirtualSensor>(
  to: T,
  from: VirtualSensor,
): T {
  const out: T = { ...to, x1: from.x1, y1: from.y1, x2: from.x2, y2: from.y2 };
  // Whether a ring is an ellipse, or a rectangle, says how its second point is read: part of its place.
  // (A box's is its shape, set up apart from where it is.)
  if (SENSOR_SPECS[to.kind].geometry === 'ring') {
    if (from.ellipse) out.ellipse = true;
    else delete out.ellipse;
    if (from.rect) out.rect = true;
    else delete out.rect;
  }
  if (from.areaA) out.areaA = from.areaA;
  else delete out.areaA;
  if (from.areaB) out.areaB = from.areaB;
  else delete out.areaB;
  if (from.more?.length) out.more = from.more;
  else delete out.more;
  return out;
}

/**
 * One more probe on a sensor that takes them, in a view `w` × `h` px: about as far from the reference as
 * the first of the others is, in the first direction round it that is on the picture and clear of the probes already there. The
 * sensor itself where it is full (MAX_PROBES) or has no probes. A sensor that logs a chosen few of its
 * readings logs the new one too.
 */
export function addSensorProbe<T extends VirtualSensor>(
  sensor: T,
  w: number,
  h: number,
): T {
  const probes = sensorProbes(sensor);
  if (probes.length < 2 || probes.length >= MAX_PROBES) return sensor;
  const short = Math.min(w, h);
  const a = probes[1];
  const ref = probes[REFERENCE_PROBE];
  const ax = (a.x - ref.x) * w;
  const ay = (a.y - ref.y) * h;
  const reach = clamp(Math.hypot(ax, ay), 0.15 * short, 0.35 * short);
  const from = Math.atan2(ay, ax);
  const clear = 0.1 * short;
  let best: SensorProbe | null = null;
  for (const turn of [60, -60, 120, -120, 180, 30, -30, 90, -90, 150, -150]) {
    const t = from + (turn * Math.PI) / 180;
    const x = ref.x + (Math.cos(t) * reach) / w;
    const y = ref.y + (Math.sin(t) * reach) / h;
    const at = { x: clamp01(x), y: clamp01(y) };
    best ??= at;
    if (x < 0.03 || x > 0.97 || y < 0.03 || y > 0.97) continue;
    if (probes.some(p => Math.hypot((p.x - x) * w, (p.y - y) * h) < clear))
      continue;
    best = at;
    break;
  }
  const out = withSensorProbes(sensor, [...probes, best!]);
  if (Array.isArray(sensor.log) && sensor.log.length)
    out.log = [...sensor.log, probeChannelKey(probes.length)];
  return out;
}

/**
 * The sensor without one of its probes. The reference stays, and so do two probes at least: asked for
 * either, it is the sensor itself. The probes after the one taken off move up a letter, and what was
 * logged of each goes with it.
 */
export function removeSensorProbe<T extends VirtualSensor>(
  sensor: T,
  index: number,
): T {
  const probes = sensorProbes(sensor);
  if (probes.length <= 2 || index === REFERENCE_PROBE || !probes[index])
    return sensor;
  const out = withSensorProbes(
    sensor,
    probes.filter((_, i) => i !== index),
  );
  if (Array.isArray(sensor.log)) {
    // What is not a probe's difference (the reference's temperature) is kept as it is.
    const diffs = probes.map((_, i) => probeChannelKey(i));
    const log = sensor.log.filter(key => !diffs.includes(key));
    probes.forEach((_, i) => {
      if (i !== index && sensor.log!.includes(probeChannelKey(i)))
        log.push(probeChannelKey(i > index ? i - 1 : i));
    });
    if (log.length) out.log = log;
    else delete out.log;
  }
  return out;
}

/** The sensor with one probe read over a rectangle, an ellipse or a ring — or, 'point', over none. */
export function shapeSensorProbe<T extends VirtualSensor>(
  sensor: T,
  index: number,
  shape: 'point' | ProbeArea['shape'],
): T {
  const probes = sensorProbes(sensor);
  const probe = probes[index];
  if (!probe) return sensor;
  const next = probes.slice();
  if (shape === 'point') next[index] = { x: probe.x, y: probe.y };
  else
    next[index] = {
      x: probe.x,
      y: probe.y,
      area: {
        shape,
        w: probe.area?.w ?? DEFAULT_PROBE_AREA,
        h: probe.area?.h ?? DEFAULT_PROBE_AREA,
        // (A ring keeps the hole it had; any other shape has none.)
        ...(shape === 'ring' && probe.area?.inner != null
          ? { inner: probe.area.inner }
          : {}),
      },
    };
  return withSensorProbes(sensor, next);
}

/**
 * One probe dragged to (fx, fy) of the picture, in a view `w` × `h` px: kept on the picture, and A and B
 * at least `minPx` of the view apart, as dragSensorPoint keeps any sensor's two points.
 */
export function dragSensorProbe<T extends VirtualSensor>(
  sensor: T,
  index: number,
  fx: number,
  fy: number,
  w: number,
  h: number,
  minPx: number,
): T {
  if (index === 0 || index === 1)
    return dragSensorPoint(sensor, index === 0 ? 1 : 2, fx, fy, w, h, minPx);
  const at = index - 2;
  if (!sensor.more?.[at]) return sensor;
  const more = sensor.more.slice();
  more[at] = { ...more[at], x: clamp01(fx), y: clamp01(fy) };
  return { ...sensor, more };
}

/**
 * One axis of a measuring area's resize, in px of the view (0…size): the area from the pointer `at`, on
 * the dragged handle's `side` of the probe, to its mirror image about `c0` — the probe as the gesture
 * found it — so the area grows both ways about the probe. It never leaves the picture: where the mirrored
 * side would pass the edge it stops there and the dragged side goes on alone, so the area (and the probe
 * at its centre) moves inward along the edge. A thermometer's own rule.
 */
function resizedSpan(
  c0: number,
  at: number,
  size: number,
  side: number,
  minPx: number,
): { lo: number; hi: number } {
  const a = clamp(at, 0, size);
  const near =
    side > 0 ? Math.max(a, c0 + minPx / 2) : Math.min(a, c0 - minPx / 2);
  const far = 2 * c0 - near;
  let lo = Math.max(0, Math.min(near, far));
  let hi = Math.min(size, Math.max(near, far));
  if (hi - lo < minPx) {
    if (lo <= 0) hi = Math.min(size, lo + minPx);
    else lo = Math.max(0, hi - minPx);
  }
  return { lo, hi };
}

/**
 * A probe's measuring area resized by one of the handles on its box: `sideX` and `sideY` say which side
 * of the probe the handle is on each way (0 = that way is not the handle's), (fx, fy) where it is dragged
 * to. `sensor` is the sensor as the drag found it; the area is never smaller than `minPx` of the view.
 */
export function resizeSensorProbe<T extends VirtualSensor>(
  sensor: T,
  index: number,
  sideX: number,
  sideY: number,
  fx: number,
  fy: number,
  w: number,
  h: number,
  minPx: number,
): T {
  const probes = sensorProbes(sensor);
  const probe = probes[index];
  if (!probe?.area || w <= 0 || h <= 0) return sensor;
  const area = { ...probe.area };
  let { x, y } = probe;
  if (sideX) {
    const span = resizedSpan(probe.x * w, fx * w, w, sideX, minPx);
    area.w = (span.hi - span.lo) / w;
    x = (span.lo + span.hi) / 2 / w;
  }
  if (sideY) {
    const span = resizedSpan(probe.y * h, fy * h, h, sideY, minPx);
    area.h = (span.hi - span.lo) / h;
    y = (span.lo + span.hi) / 2 / h;
  }
  const next = probes.slice();
  next[index] = { x, y, area };
  return withSensorProbes(sensor, next);
}

/**
 * The hole of a probe that reads a ring, dragged: its edge goes to (fx, fy) of the picture — measured
 * from the probe in the outline's own radii, so the handle may be pulled any way — and never closes or
 * meets the outline (regionSample.ts ringInner). The sensor itself where the probe reads no ring.
 */
export function holeSensorProbe<T extends VirtualSensor>(
  sensor: T,
  index: number,
  fx: number,
  fy: number,
): T {
  const probes = sensorProbes(sensor);
  const probe = probes[index];
  const area = probe?.area;
  if (!area || area.shape !== 'ring' || !(area.w > 0) || !(area.h > 0))
    return sensor;
  const reach = Math.hypot(
    (fx - probe.x) / (area.w / 2),
    (fy - probe.y) / (area.h / 2),
  );
  const next = probes.slice();
  next[index] = {
    x: probe.x,
    y: probe.y,
    area: { ...area, inner: Math.round(ringInner(reach) * 1000) / 1000 },
  };
  return withSensorProbes(sensor, next);
}

// ---- Reading a frame ----------------------------------------------------------------------------------
// In layers, each knowing nothing of the next:
//
//   a SHAPE is sampled         a spot gives its pixels, each once (SpotPixels: spotPixels); a path the
//                              temperatures along it, in order (PathSamples: pathSamples); a probe its
//                              point, or the mean of its measuring area (readProbe)
//   a READING is made of it    one function for each ReadingKind (READINGS)
//   a CONVERSION is laid over  a physical law, with the numbers the sensor was set up with (CONVERSIONS)
//
// and over a run of frames a channel that is made of another — its rate of change, how far it is from
// where it began (SensorChannel.derive) — is worked out by sensorSeries. Which reading and which
// conversion a kind is, SENSOR_SPECS says. So a new reading is a function and a row; a new shape is a
// sampler, and every reading of its class reads it.

/** A decoded thermal frame: °C, row-major (index = y × width + x). */
export interface SensorFrame {
  temps: ArrayLike<number>;
  width: number;
  height: number;
}

/** What turns pixels into centimetres: null until the picture carries a scale bar. */
export interface SensorCalibration {
  cmPerPx: number | null;
}

/** Where a reading is, for the marker to show: all in fractions of the picture, angles in degrees. */
export interface SensorMarks {
  /** A point the sensor found: a front, an edge, a hot spot, the hottest point of a ring or of an area. */
  point?: { x: number; y: number };
  /**
   * A ring's coldest point, where it is not its hottest one (a ring all at one temperature has none) — and
   * an area's (one all at one temperature has neither point).
   */
  cold?: { x: number; y: number };
  /** Two points it found: the two sides of a spot's width. */
  span?: [{ x: number; y: number }, { x: number; y: number }];
  /** A direction: the way heat flows, the way to the hottest point (a ring's own angle: readSensor). */
  angle?: number;
  /** A histogram's bars, each 0..1 of the tallest, from coldest to hottest. */
  bars?: number[];
  /**
   * The pixels an isotherm area counted, as runs along the frame's rows: y, first x and length, one after
   * another, in frame pixels — what the marker shades, so what is counted is what is seen.
   */
  runs?: number[];
}

export interface SensorReading {
  /** By channel key; NaN where there is no reading. A `time` channel is not in it (sensorSeries). */
  values: Record<string, number>;
  marks: SensorMarks;
}

const SIGMA = 5.670374419e-8; // Stefan–Boltzmann, W/(m²·K⁴)
const KELVIN = 273.15;

// (The recording format writes −273.15 where it has no reading.)
const valid = (t: number) => Number.isFinite(t) && t > -273;

function pixel(f: SensorFrame, X: number, Y: number): number {
  const px = Math.min(f.width - 1, Math.max(0, Math.floor(X)));
  const py = Math.min(f.height - 1, Math.max(0, Math.floor(Y)));
  const t = f.temps[py * f.width + px];
  return valid(t) ? t : NaN;
}

/**
 * The temperature AT a point of the frame, between the four pixels whose centres are about it — for
 * what is found to a part of a pixel (a front, an edge, a width, a direction round a ring), where the
 * nearest pixel's reading would put every position half a pixel out. Where one of the four has no
 * reading, the nearest pixel's.
 */
function between(f: SensorFrame, X: number, Y: number): number {
  const u = Math.min(f.width - 1, Math.max(0, X - 0.5));
  const v = Math.min(f.height - 1, Math.max(0, Y - 0.5));
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const x1 = Math.min(f.width - 1, x0 + 1);
  const y1 = Math.min(f.height - 1, y0 + 1);
  const a = f.temps[y0 * f.width + x0];
  const b = f.temps[y0 * f.width + x1];
  const c = f.temps[y1 * f.width + x0];
  const d = f.temps[y1 * f.width + x1];
  if (!valid(a) || !valid(b) || !valid(c) || !valid(d)) return pixel(f, X, Y);
  const fx = u - x0;
  const fy = v - y0;
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/** A probe's reading: the mean of the 3 × 3 pixels about a point — one pixel's noise is a tenth of a degree. */
function probe(f: SensorFrame, X: number, Y: number): number {
  const cx = Math.min(f.width - 1, Math.max(0, Math.floor(X)));
  const cy = Math.min(f.height - 1, Math.max(0, Math.floor(Y)));
  let sum = 0;
  let n = 0;
  for (let y = Math.max(0, cy - 1); y <= Math.min(f.height - 1, cy + 1); y++) {
    for (let x = Math.max(0, cx - 1); x <= Math.min(f.width - 1, cx + 1); x++) {
      const t = f.temps[y * f.width + x];
      if (valid(t)) {
        sum += t;
        n++;
      }
    }
  }
  return n ? sum / n : NaN;
}

/** The sensor's length in frame pixels: a line's, a pair's gap, a ring's radius. */
export function sensorLengthPx(
  s: { x1: number; y1: number; x2: number; y2: number },
  width: number,
  height: number,
): number {
  return Math.hypot((s.x2 - s.x1) * width, (s.y2 - s.y1) * height);
}

/** A path as it is sampled: the temperatures along it, in order. */
interface PathSamples {
  /** Readings at evenly spaced places from its start (NaN where there is none). */
  t: number[];
  /** Frame pixels between two of them, and along the whole of it. */
  ds: number;
  length: number;
  /** Where a place along it is on the picture — a sample's index, or between two — in fractions of it. */
  at: (index: number) => { x: number; y: number };
}

/** The segment from A to B. */
function lineSamples(
  f: SensorFrame,
  s: Pick<VirtualSensor, 'x1' | 'y1' | 'x2' | 'y2'>,
): PathSamples {
  const X1 = s.x1 * f.width;
  const Y1 = s.y1 * f.height;
  const X2 = s.x2 * f.width;
  const Y2 = s.y2 * f.height;
  const length = Math.hypot(X2 - X1, Y2 - Y1);
  const n = Math.round(clamp(length, 8, 400)) + 1;
  const t: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    t[i] = between(f, X1 + (X2 - X1) * u, Y1 + (Y2 - Y1) * u);
  }
  return {
    t,
    ds: length / (n - 1),
    length,
    at: index => alongLine(s, index, n),
  };
}

/**
 * Round a ring, evenly by its own angle, counter-clockwise from its right: a path that comes back to
 * where it began (the place after its last is its first).
 */
function ringSamples(f: SensorFrame, sensor: VirtualSensor): PathSamples {
  const cx = sensor.x1 * f.width;
  const cy = sensor.y1 * f.height;
  // Round the ring by its own angle — the one a circle of these two radii is drawn with — so an
  // ellipse is read as the circle it is the side view of: evenly round the thing itself, and its
  // hottest direction the one on the thing. On a circle that is the angle on screen.
  const { rx, ry } = ringRadii(sensor, f.width, f.height);
  const round =
    Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  const n = Math.round(clamp(round, 24, 720));
  const onRim = (i: number) => {
    const a = (2 * Math.PI * i) / n;
    return { x: cx + rx * Math.cos(a), y: cy - ry * Math.sin(a) };
  };
  const t: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const at = onRim(i);
    t[i] = between(f, at.x, at.y);
  }
  return {
    t,
    ds: round / n,
    length: round,
    at: index => {
      const at = onRim(index);
      return { x: at.x / f.width, y: at.y / f.height };
    },
  };
}

/** A sensor's path, as its kind lays it: round its ring, or along its line from A to B. */
const pathSamples = (f: SensorFrame, sensor: VirtualSensor): PathSamples =>
  SENSOR_SPECS[sensor.kind].geometry === 'ring'
    ? ringSamples(f, sensor)
    : lineSamples(f, sensor);
/** A 1-2-1 smoothing, over the neighbours that have a reading. */
function smooth(t: number[]): number[] {
  return t.map((v, i) => {
    if (!Number.isFinite(v)) return NaN;
    let sum = 2 * v;
    let w = 2;
    for (const j of [i - 1, i + 1]) {
      if (j >= 0 && j < t.length && Number.isFinite(t[j])) {
        sum += t[j];
        w++;
      }
    }
    return sum / w;
  });
}

const mean = (values: number[]): number => {
  let sum = 0;
  let n = 0;
  for (const v of values) {
    if (Number.isFinite(v)) {
      sum += v;
      n++;
    }
  }
  return n ? sum / n : NaN;
};

/** Where on the line a sample index is, as a point of the picture. */
const alongLine = (
  s: Pick<VirtualSensor, 'x1' | 'y1' | 'x2' | 'y2'>,
  index: number,
  count: number,
) => {
  const u = count > 1 ? index / (count - 1) : 0;
  return { x: s.x1 + (s.x2 - s.x1) * u, y: s.y1 + (s.y2 - s.y1) * u };
};

/** Least squares slope of v against x, over the finite pairs; NaN with fewer than `min` or no spread. */
function slopeOf(
  x: number[],
  v: number[],
  from: number,
  to: number,
  min: number,
): { slope: number; intercept: number } {
  let n = 0;
  let sx = 0;
  let sv = 0;
  let sxx = 0;
  let sxv = 0;
  for (let i = Math.max(0, from); i <= Math.min(x.length - 1, to); i++) {
    if (!Number.isFinite(x[i]) || !Number.isFinite(v[i])) continue;
    n++;
    sx += x[i];
    sv += v[i];
    sxx += x[i] * x[i];
    sxv += x[i] * v[i];
  }
  const den = n * sxx - sx * sx;
  if (n < min || Math.abs(den) < 1e-12) return { slope: NaN, intercept: NaN };
  const slope = (n * sxv - sx * sv) / den;
  return { slope, intercept: (sv - slope * sx) / n };
}

/**
 * A spot as it is sampled: its pixels, each once, row by row from the top and left to right along a row —
 * x and y in frame pixels, t what the frame has there (which may be no reading). What a reading of a spot
 * is made of: it does not ask what shape the spot is.
 */
type SpotPixels = (visit: (x: number, y: number, t: number) => void) => void;

/**
 * The pixels of a box sensor's region (its rectangle, or the ellipse that fills it), each once. `hole`:
 * the part of that ellipse, each way, that is left out of its middle — a probe's ring.
 */
function eachRegionPixel(
  f: SensorFrame,
  s: Pick<VirtualSensor, 'x1' | 'y1' | 'x2' | 'y2' | 'ellipse'>,
  visit: (x: number, y: number, t: number) => void,
  hole = 0,
): void {
  const xa = Math.min(s.x1, s.x2) * f.width;
  const xb = Math.max(s.x1, s.x2) * f.width;
  const ya = Math.min(s.y1, s.y2) * f.height;
  const yb = Math.max(s.y1, s.y2) * f.height;
  const cx = (xa + xb) / 2;
  const cy = (ya + yb) / 2;
  const rx = Math.max(0.5, (xb - xa) / 2);
  const ry = Math.max(0.5, (yb - ya) / 2);
  // A pixel is in when its centre is; a region thinner than a pixel still holds the one under its centre.
  const x0 = clamp(Math.round(xa), 0, f.width - 1);
  const x1 = clamp(Math.max(x0, Math.round(xb) - 1), 0, f.width - 1);
  const y0 = clamp(Math.round(ya), 0, f.height - 1);
  const y1 = clamp(Math.max(y0, Math.round(yb) - 1), 0, f.height - 1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (s.ellipse) {
        const u = (x + 0.5 - cx) / rx;
        const v = (y + 0.5 - cy) / ry;
        const d2 = u * u + v * v;
        if (d2 > 1 && !(x0 === x1 && y0 === y1)) continue;
        if (d2 < hole * hole) continue;
      }
      visit(x, y, f.temps[y * f.width + x]);
    }
  }
}

/** What one probe reads: the point it stands on (probe) — or the mean of the pixels in its measuring area. */
function readProbe(f: SensorFrame, p: SensorProbe): number {
  if (!p.area) return probe(f, p.x * f.width, p.y * f.height);
  let sum = 0;
  let n = 0;
  eachRegionPixel(
    f,
    {
      x1: p.x - p.area.w / 2,
      y1: p.y - p.area.h / 2,
      x2: p.x + p.area.w / 2,
      y2: p.y + p.area.h / 2,
      ellipse: p.area.shape !== 'rect',
    },
    (_x, _y, t) => {
      if (!valid(t)) return;
      sum += t;
      n++;
    },
    p.area.shape === 'ring' ? ringInner(p.area.inner) : 0,
  );
  return n ? sum / n : NaN;
}

/**
 * The pixels inside a ring that reads what is in it (a heat flux sensor's): of its disc, or of the
 * rectangle about its centre.
 */
function eachDiscPixel(
  f: SensorFrame,
  sensor: VirtualSensor,
  visit: (x: number, y: number, t: number) => void,
): void {
  const W = f.width;
  const H = f.height;
  const cx = sensor.x1 * W;
  const cy = sensor.y1 * H;
  const radii = ringRadii(sensor, W, H);
  const rx = Math.max(1.5, radii.rx);
  const ry = Math.max(1.5, radii.ry);
  const rect = !!sensor.rect;
  for (
    let y = Math.max(0, Math.floor(cy - ry));
    y <= Math.min(H - 1, Math.ceil(cy + ry));
    y++
  ) {
    for (
      let x = Math.max(0, Math.floor(cx - rx));
      x <= Math.min(W - 1, Math.ceil(cx + rx));
      x++
    ) {
      const u = x + 0.5 - cx;
      const v = y + 0.5 - cy;
      // (A circle's two radii are one.)
      if (rect ? Math.abs(u) > rx || Math.abs(v) > ry : u * u + v * v > rx * rx)
        continue;
      visit(x, y, f.temps[y * W + x]);
    }
  }
}

/** A sensor's spot, as its kind lays it: what is inside its ring, or its box's region. */
const spotPixels = (f: SensorFrame, sensor: VirtualSensor): SpotPixels =>
  SENSOR_SPECS[sensor.kind].geometry === 'ring'
    ? visit => eachDiscPixel(f, sensor, visit)
    : visit => eachRegionPixel(f, sensor, visit);

interface SpotStats {
  count: number;
  mean: number;
  min: number;
  max: number;
  sd: number;
}

/** A spot's readings, coldest first: what its median and the range of its middle 90% are read off. */
function sortedOf(pixels: SpotPixels): number[] {
  const all: number[] = [];
  pixels((_x, _y, t) => {
    if (valid(t)) all.push(t);
  });
  return all.sort((a, b) => a - b);
}

/** The reading a part `p` of the way up a sorted list (NaN of an empty one). */
const partWayUp = (sorted: ArrayLike<number>, p: number): number =>
  sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
    : NaN;

/** A spot's pixels that have a reading: how many, their mean, their extremes and their spread. */
function statsOf(pixels: SpotPixels): SpotStats {
  let n = 0;
  let sum = 0;
  let sq = 0;
  let mn = Infinity;
  let mx = -Infinity;
  pixels((_x, _y, t) => {
    if (!valid(t)) return;
    n++;
    sum += t;
    sq += t * t;
    if (t < mn) mn = t;
    if (t > mx) mx = t;
  });
  if (!n) return { count: 0, mean: NaN, min: NaN, max: NaN, sd: NaN };
  const m = sum / n;
  return {
    count: n,
    mean: m,
    min: mn,
    max: mx,
    sd: Math.sqrt(Math.max(0, sq / n - m * m)),
  };
}

/**
 * The plane through a spot's readings, by least squares about (cx, cy) in frame pixels: its two slopes,
 * K per pixel across and down. Null with fewer than five readings, or all of them in a line.
 */
function planeThrough(
  pixels: SpotPixels,
  cx: number,
  cy: number,
): { gx: number; gy: number } | null {
  let n = 0;
  let su = 0;
  let sv = 0;
  let st = 0;
  let suu = 0;
  let suv = 0;
  let svv = 0;
  let sut = 0;
  let svt = 0;
  pixels((x, y, t) => {
    if (!valid(t)) return;
    const u = x + 0.5 - cx;
    const v = y + 0.5 - cy;
    n++;
    su += u;
    sv += v;
    st += t;
    suu += u * u;
    suv += u * v;
    svv += v * v;
    sut += u * t;
    svt += v * t;
  });
  if (n < 5) return null;
  const a = suu - (su * su) / n;
  const b = suv - (su * sv) / n;
  const c = svv - (sv * sv) / n;
  const p = sut - (su * st) / n;
  const q = svt - (sv * st) / n;
  const det = a * c - b * b;
  if (!(Math.abs(det) > 1e-9)) return null;
  return { gx: (p * c - q * b) / det, gy: (q * a - p * b) / det };
}
/** K per pixel → K per metre, with a scale. */
const perMetre = (perPx: number, cal: SensorCalibration) =>
  cal.cmPerPx ? perPx / (cal.cmPerPx / 100) : NaN;

const NO_SCALE: SensorCalibration = { cmPerPx: null };

/**
 * The temperature a front or an isotherm sensor starts at: halfway between the coldest and the hottest
 * the sensor has under it in this frame, so it has something to find the moment it is put down.
 */
export function defaultThreshold(
  sensor: VirtualSensor,
  f: SensorFrame,
): number | null {
  let mn = Infinity;
  let mx = -Infinity;
  const take = (t: number) => {
    if (!Number.isFinite(t)) return;
    if (t < mn) mn = t;
    if (t > mx) mx = t;
  };
  if (SENSOR_SPECS[sensor.kind].geometry === 'box')
    eachRegionPixel(f, sensor, (_x, _y, t) => valid(t) && take(t));
  else lineSamples(f, sensor).t.forEach(take);
  return mx > mn
    ? Math.round(((mn + mx) / 2) * 10) / 10
    : Number.isFinite(mn)
    ? mn
    : null;
}

// ---- What a line sensor finds on the curve under it ---------------------------------------------------
// Each is worked out once, here, for the reading (readSensor) and for a chart of that curve with what was
// found marked on it (sensorProfile): the two cannot say different things.

/** Where a curve first crosses a level, in samples from its start; NaN where it does not, or has none. */
function crossingOf(s: number[], level: number | null): number {
  if (level == null) return NaN;
  for (let i = 0; i < s.length - 1; i++) {
    const a = s[i] - level;
    const b = s[i + 1] - level;
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (a === 0 || a * b < 0) return i + (a === b ? 0 : a / (a - b));
  }
  return NaN;
}

interface SpotOnLine {
  /** The level the curve stands at clear of the spot: the mean of its two ends. */
  base: number;
  /** The sample furthest from that level (−1: none), its reading, and how far from the level it is. */
  at: number;
  peak: number;
  height: number;
  /** Half way from the level to the peak, and where the curve is back at it each side, in samples. */
  half: number;
  left: number;
  right: number;
  /** Whether the line spans the spot: a half height on both sides, of a spot that stands out at all. */
  wide: boolean;
}

function spotOf(s: number[]): SpotOnLine {
  const n = s.length;
  const base = mean([s[0], s[1], s[2], s[n - 3], s[n - 2], s[n - 1]]);
  let at = -1;
  let dev = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(s[i] - base);
    if (Number.isFinite(d) && d > dev) {
      dev = d;
      at = i;
    }
  }
  const out: SpotOnLine = {
    base,
    at,
    peak: NaN,
    height: NaN,
    half: NaN,
    left: NaN,
    right: NaN,
    wide: false,
  };
  if (at >= 0 && Number.isFinite(base)) {
    const height = s[at] - base;
    out.peak = s[at];
    out.height = height;
    // Out from the peak each way, to where the curve is back at half its height.
    const half = base + height / 2;
    const crossing = (step: 1 | -1): number => {
      for (let i = at; i + step >= 0 && i + step < n; i += step) {
        const a = s[i] - half;
        const b = s[i + step] - half;
        if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
        if (a * b <= 0 && a !== b) return i + step * (a / (a - b));
      }
      return NaN;
    };
    out.half = half;
    out.left = crossing(-1);
    out.right = crossing(1);
    // A spot the line does not span — no half height on one side — has no width to read.
    out.wide =
      Number.isFinite(out.left) &&
      Number.isFinite(out.right) &&
      Math.abs(height) >= 0.2;
  }
  return out;
}

interface EdgeOnLine {
  /** The sample where the curve is steepest (−1: none). */
  at: number;
  /** The level before the edge and the level after it, each taken clear of the slope; their difference. */
  before: number;
  after: number;
  step: number;
  /** Whether that is an edge at all: a step of a fifth of a degree or more. */
  found: boolean;
}

function edgeOf(s: number[], ds: number): EdgeOnLine {
  const n = s.length;
  let at = -1;
  let steepest = 0;
  for (let i = 1; i < n - 1; i++) {
    const d = (s[i + 1] - s[i - 1]) / (2 * ds);
    if (Number.isFinite(d) && Math.abs(d) > Math.abs(steepest)) {
      steepest = d;
      at = i;
    }
  }
  const out: EdgeOnLine = {
    at,
    before: NaN,
    after: NaN,
    step: NaN,
    found: false,
  };
  if (at > 0) {
    // The step is the level after the edge less the level before it, each taken clear of the slope.
    out.before = mean(s.slice(0, Math.max(1, at - 2)));
    out.after = mean(s.slice(Math.min(n - 1, at + 3)));
    out.step = out.after - out.before;
    out.found = Number.isFinite(out.step) && Math.abs(out.step) >= 0.2;
  }
  return out;
}

interface RoundARing {
  /** How many places round the ring are read. */
  n: number;
  /** The reading at each, and the same smoothed round the ring. */
  raw: number[];
  s: number[];
  /** The hottest and the coldest of the smoothed (−1: no reading at all), and what they read. */
  hot: number;
  cold: number;
  max: number;
  min: number;
}

/** What is found round a closed path: its readings smoothed round it, and the hottest and coldest. */
function roundTheRing(path: PathSamples): RoundARing {
  const raw = path.t;
  const n = raw.length;
  // Smoothed round the ring, so the hottest direction is a stretch of it and not one pixel.
  const s = raw.map((v, i) =>
    mean([raw[(i + n - 1) % n], v, v, raw[(i + 1) % n]]),
  );
  let hot = -1;
  let cold = -1;
  let mx = -Infinity;
  let mn = Infinity;
  s.forEach((v, i) => {
    if (!Number.isFinite(v)) return;
    if (v > mx) {
      mx = v;
      hot = i;
    }
    if (v < mn) {
      mn = v;
      cold = i;
    }
  });
  return { n, raw, s, hot, cold, max: mx, min: mn };
}
/** What a line sensor found on its curve, in the curve's own x (SensorProfile) and °C. */
export type SensorFound =
  /** The line fitted through the curve: T = intercept + slope · x. */
  | { kind: 'gradient'; slope: number; intercept: number }
  /** The temperature a front is followed at (null: none set), and where the curve first crosses it. */
  | { kind: 'front'; level: number | null; at: number }
  /** Where the curve is steepest, and the levels before and after. "at" is NaN where there is no edge. */
  | { kind: 'edge'; at: number; before: number; after: number }
  /**
   * A spot's level clear of it, its peak, half way between the two and where the curve is at that each
   * side. "left" and "right" are NaN where the line does not span the spot.
   */
  | {
      kind: 'width';
      base: number;
      peakAt: number;
      peak: number;
      half: number;
      left: number;
      right: number;
    }
  /** Round a ring: its hottest and its coldest direction and what each reads, and the mean round it. */
  | {
      kind: 'ring';
      hotAt: number;
      hot: number;
      coldAt: number;
      cold: number;
      mean: number;
    };

/** The curve a sensor reads along its line or round its ring in one frame, and what it found on it. */
export interface SensorProfile {
  /**
   * What x is: pixels of the frame along the line from A — or degrees round a ring, counter-clockwise
   * from its right.
   */
  axis: 'px' | 'deg';
  /** Where each sample is. */
  x: number[];
  /** The temperature there as the frame has it, °C (NaN where there is none)… */
  raw: number[];
  /** …and as the sensor reads it: smoothed first, by every kind but the gradient ruler. */
  t: number[];
  /** The whole of the axis: the line's length in pixels, or 360. */
  span: number;
  found: SensorFound;
}

/**
 * The curve under a line sensor (a gradient ruler, a front, an edge, a width) or round a ring, as the
 * sensor reads it in this frame, with what it found on it — for a chart of the profile: the same samples
 * and the same finds readSensor makes its readings of. Null for every other kind.
 */
export function sensorProfile(
  sensor: VirtualSensor,
  f: SensorFrame,
): SensorProfile | null {
  if (sensor.kind === 'ring') {
    const ring = roundTheRing(pathSamples(f, sensor));
    const deg = (i: number) => (i >= 0 ? (360 * i) / ring.n : NaN);
    return {
      axis: 'deg',
      x: ring.raw.map((_, i) => (360 * i) / ring.n),
      raw: ring.raw,
      t: ring.s,
      span: 360,
      found: {
        kind: 'ring',
        hotAt: deg(ring.hot),
        hot: ring.hot >= 0 ? ring.max : NaN,
        coldAt: deg(ring.cold),
        cold: ring.hot >= 0 ? ring.min : NaN,
        mean: mean(ring.raw),
      },
    };
  }
  if (
    sensor.kind !== 'gradient' &&
    sensor.kind !== 'front' &&
    sensor.kind !== 'edge' &&
    sensor.kind !== 'width'
  )
    return null;
  const { t: raw, ds, length } = lineSamples(f, sensor);
  const x = raw.map((_, i) => i * ds);
  const line = (t: number[], found: SensorFound): SensorProfile => ({
    axis: 'px',
    x,
    raw,
    t,
    span: length,
    found,
  });
  switch (sensor.kind) {
    case 'gradient': {
      const fit = slopeOf(x, raw, 0, raw.length - 1, 3);
      return line(raw, { kind: 'gradient', ...fit });
    }
    case 'front': {
      const s = smooth(raw);
      const level = sensorParam(sensor, 'threshold');
      return line(s, { kind: 'front', level, at: crossingOf(s, level) * ds });
    }
    case 'edge': {
      const s = smooth(smooth(raw));
      const edge = edgeOf(s, ds);
      return line(s, {
        kind: 'edge',
        at: edge.found ? edge.at * ds : NaN,
        before: edge.before,
        after: edge.after,
      });
    }
    case 'width': {
      const s = smooth(raw);
      const spot = spotOf(s);
      return line(s, {
        kind: 'width',
        base: spot.base,
        peakAt: spot.at >= 0 ? spot.at * ds : NaN,
        peak: spot.peak,
        half: spot.half,
        left: spot.wide ? spot.left * ds : NaN,
        right: spot.wide ? spot.right * ds : NaN,
      });
    }
  }
}

// ---- What is made of a sample: the readings -------------------------------------------------------------
// One function for each ReadingKind, in READINGS. Each samples the sensor's shape — a spot's pixels
// (spotPixels), a path's temperatures (pathSamples), a probe's point or area (readProbe) — and makes its
// values and its marks of the sample. None knows a physical law (CONVERSIONS, below) or a clock
// (SensorChannel.derive, sensorSeries). A new reading is a function here, its name in READINGS, and the
// kind's row in SENSOR_SPECS.

/**
 * What a reading function gives: the frame's values and marks, and — not for the caller — what a
 * conversion is laid over, where that is not one of the values themselves.
 */
interface Taken extends SensorReading {
  /** The temperature gradient it found, K per frame pixel (conduction). */
  gradient?: number;
  /** The mean temperature of a region, °C, and how many pixels that is the mean of (heatLoss). */
  mean?: number;
  pixels?: number;
}

type Reader = (sensor: VirtualSensor, f: SensorFrame) => Taken;

const taken = (): Taken => ({ values: {}, marks: {} });

/**
 * The cells of a thermometer's measuring area, as the app's thermometer takes them (regionSample.ts
 * regionAverageCelsius, cell for cell and in its order): every cell of the box whose centre is in the
 * rectangle, or in the ellipse, or in the ring (the ellipse without its hole) — and, where not one of
 * them has a reading, the cell under the centre.
 */
function eachAreaCell(
  f: SensorFrame,
  r: RegionSpec,
  visit: (x: number, y: number, t: number) => void,
): void {
  let read = false;
  const hole2 = (r.inner ?? 0) * (r.inner ?? 0);
  for (let py = r.y0; py <= r.y1; py++) {
    for (let px = r.x0; px <= r.x1; px++) {
      if (r.ellipse) {
        const dx = (px + 0.5 - r.ccx) / r.rx;
        const dy = (py + 0.5 - r.ccy) / r.ry;
        const d2 = dx * dx + dy * dy;
        if (d2 > 1 || d2 < hole2) continue;
      }
      const t = f.temps[py * f.width + px];
      if (valid(t)) read = true;
      visit(px, py, t);
    }
  }
  if (!read) visit(r.cx, r.cy, f.temps[r.cy * f.width + r.cx]);
}

/**
 * How much less extreme than a spot's own temperature a pixel may be and still be part of the spot, °C.
 * Half a degree is several times a camera's noise and well inside what tells one spot from the next.
 */
const SPOT_BAND = 0.5;

/** A place on the frame, in pixels: (0.5, 0.5) is the middle of the first pixel. */
interface Place {
  x: number;
  y: number;
}

/**
 * The middle of the patch about one pixel of a spot: every pixel within `band` of that pixel's
 * temperature that is joined to it, the eight neighbors of each. (`smoothed` is NaN outside the spot,
 * and NaN is not within the band.)
 *
 * A place is always on the spot: where the middle of the patch is not — a patch that runs round the
 * hole of a ring has its middle in the hole — it is the pixel of the patch nearest that middle.
 */
function patchMiddle(
  smoothed: Float64Array,
  W: number,
  H: number,
  from: number,
  band: number,
): Place {
  const best = smoothed[from];
  const seen = new Uint8Array(W * H);
  const stack = [from];
  const patch: number[] = [];
  seen[from] = 1;
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  while (stack.length) {
    const i = stack.pop() as number;
    const x = i % W;
    const y = (i - x) / W;
    patch.push(i);
    sumX += x;
    sumY += y;
    count++;
    for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++) {
      for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) {
        const j = v * W + u;
        if (seen[j]) continue;
        if (!(Math.abs(smoothed[j] - best) <= band)) continue;
        seen[j] = 1;
        stack.push(j);
      }
    }
  }
  const middle = { x: sumX / count + 0.5, y: sumY / count + 0.5 };
  const under = Math.floor(middle.y) * W + Math.floor(middle.x);
  if (Number.isFinite(smoothed[under])) return middle;
  let nearest = from;
  let least = Infinity;
  for (const i of patch) {
    const x = i % W;
    const y = (i - x) / W;
    const d = (x + 0.5 - middle.x) ** 2 + (y + 0.5 - middle.y) ** 2;
    if (d < least) {
      least = d;
      nearest = i;
    }
  }
  const nx = nearest % W;
  return { x: nx + 0.5, y: (nearest - nx) / W + 0.5 };
}

/**
 * A spot's hottest and coldest temperatures and where the two are: what a thermometer's two dots and a
 * hot-spot tracker's cross-hair show, found one way, so the two say the same of the same region.
 *
 * Each pixel is taken as the mean of the 3 × 3 about it, so an extreme is a place on the surface and not
 * the frame's noisiest pixel. Its temperature is that of the most extreme of those. Where it is, is the
 * middle of the patch about that point: every pixel within SPOT_BAND of it that is joined to it. A spot
 * that is one temperature all over — melting ice, a plate at a boil — has no most extreme point: noise
 * picks another pixel in every frame, and the place leapt from one end of the spot to the other (28
 * pixels between two frames of the ice of the website's "thermal equilibration" recording; the middle
 * of the patch moves less than one there). Over a sharp spot the patch is the few pixels at its top, and the place is
 * the one it was. Only what is joined to the extreme counts, so of two spots as hot as each other the
 * place is on one of them and not between the two. And the band is never more than half of what lies
 * between the hottest and the coldest, so over a surface that is nearly even the two patches share no
 * pixel and the two places stay apart.
 *
 * Neither place where no pixel has a reading.
 */
function extremesOf(
  f: SensorFrame,
  pixels: SpotPixels,
): { max: number; min: number; hot: Place | null; cold: Place | null } {
  const W = f.width;
  const H = f.height;
  let mx = -Infinity;
  let mn = Infinity;
  let hot = -1;
  let cold = -1;
  // (NaN outside the spot, and where there is no reading.)
  const smoothed = new Float64Array(W * H).fill(NaN);
  pixels((x, y) => {
    const t = probe(f, x, y);
    if (!Number.isFinite(t)) return;
    smoothed[y * W + x] = t;
    if (t > mx) {
      mx = t;
      hot = y * W + x;
    }
    if (t < mn) {
      mn = t;
      cold = y * W + x;
    }
  });
  if (hot < 0) return { max: mx, min: mn, hot: null, cold: null };
  const band = Math.min(SPOT_BAND, (mx - mn) / 2);
  return {
    max: mx,
    min: mn,
    hot: patchMiddle(smoothed, W, H, hot, band),
    cold: patchMiddle(smoothed, W, H, cold, band),
  };
}

/** A probe's measuring area as the thermometer's own sampler takes it (regionSample.ts). */
const measureAreaOf = (a: ProbeArea): MeasureArea => ({
  kind: a.shape,
  w: a.w,
  h: a.h,
  ...(a.shape === 'ring' ? { inner: ringInner(a.inner) } : {}),
});

/** The cells of a thermometer's measuring area as a spot; null for one at a point, or of no size. */
function thermometerArea(
  sensor: Pick<VirtualSensor, 'x1' | 'y1' | 'areaA'>,
  f: SensorFrame,
): SpotPixels | null {
  if (!sensor.areaA) return null;
  const spec = regionSpec(
    sensor.x1,
    sensor.y1,
    measureAreaOf(sensor.areaA),
    f.width,
    f.height,
  );
  return spec ? visit => eachAreaCell(f, spec, visit) : null;
}

/**
 * What a thermometer reads: the pixel under its point — or, with a measuring area, the mean of the
 * area's cells (the app's own thermometer, to the bit: regionSample.ts), how uneven they are, the
 * hottest and coldest places among them, and how they are spread (their median, and the range the
 * middle 90% of them span).
 */
const readThermometer: Reader = (sensor, f) => {
  const out = taken();
  const { values, marks } = out;
  const W = f.width;
  const H = f.height;
  const cell = (px: number, py: number) => {
    const t = f.temps[py * W + px];
    return valid(t) ? t : NaN;
  };
  const area: MeasureArea = sensor.areaA
    ? measureAreaOf(sensor.areaA)
    : POINT_AREA;
  values.T = regionAverageCelsius(sensor.x1, sensor.y1, area, cell, W, H);
  if (!sensor.areaA) return out;
  values.sd = NaN;
  values.max = NaN;
  values.min = NaN;
  values.median = NaN;
  values.spread = NaN;
  // (An area of no size is read as its point: one pixel is neither uneven nor has two ends.)
  const pixels = thermometerArea(sensor, f);
  if (!pixels) return out;
  values.sd = statsOf(pixels).sd;
  const sorted = sortedOf(pixels);
  values.median = partWayUp(sorted, 0.5);
  values.spread = partWayUp(sorted, 0.95) - partWayUp(sorted, 0.05);
  const { max, min, hot, cold } = extremesOf(f, pixels);
  if (hot && cold) {
    values.max = max;
    values.min = min;
    // (An area all at one temperature has no hottest point, and no coldest.)
    if (max > min) {
      marks.point = { x: hot.x / W, y: hot.y / H };
      marks.cold = { x: cold.x / W, y: cold.y / H };
    }
  }
  return out;
};

/** The temperature of a region: the mean of its pixels. */
const readTemperature: Reader = (sensor, f) => {
  const out = taken();
  const stats = statsOf(spotPixels(f, sensor));
  out.values.T = stats.mean;
  out.mean = stats.mean;
  out.pixels = stats.count;
  return out;
};

/** How a region's temperatures are spread: the median, the middle 90%, and a histogram. */
const readDistribution: Reader = (sensor, f) => {
  const out = taken();
  const { values, marks } = out;
  const all = sortedOf(spotPixels(f, sensor));
  const at = (p: number) => partWayUp(all, p);
  values.median = at(0.5);
  values.spread = at(0.95) - at(0.05);
  if (all.length >= 4) {
    // Binned over the middle 98%: a few stray pixels at either end would otherwise stretch the axis and
    // leave every other pixel in one bar. Those few are counted in the end bars.
    const BARS = 14;
    const lo = at(0.01);
    const span = at(0.99) - lo || 1;
    const counts: number[] = new Array(BARS).fill(0);
    for (const t of all)
      counts[clamp(Math.floor(((t - lo) / span) * BARS), 0, BARS - 1)]++;
    const top = Math.max(...counts);
    marks.bars = counts.map(c => c / top);
  }
  return out;
};

/**
 * How the temperatures of a spot are spread, for whoever draws them as a histogram: every reading in it,
 * coldest first, with the median and the two ends of the middle 90% — the numbers a thermometer over an
 * area (or a distribution sensor) reads as T₅₀ and ΔT₉₀, of the same cells. Null for a sensor that reads
 * no region (a thermometer at a point, a line, a pair) or a region with no reading in it.
 */
export interface SpotDistribution {
  /** Every reading of the spot, °C, coldest first. */
  temps: number[];
  median: number;
  /** The 5th and the 95th of a hundred: ΔT₉₀ is `high − low`. */
  low: number;
  high: number;
}

export function spotDistribution(
  sensor: VirtualSensor,
  f: SensorFrame,
): SpotDistribution | null {
  const spec = SENSOR_SPECS[sensor.kind];
  if (!spec) return null;
  const pixels =
    sensor.kind === 'thermometer'
      ? thermometerArea(sensor, f)
      : spec.geometry === 'box'
      ? spotPixels(f, sensor)
      : null;
  if (!pixels) return null;
  const temps = sortedOf(pixels);
  if (!temps.length) return null;
  return {
    temps,
    median: partWayUp(temps, 0.5),
    low: partWayUp(temps, 0.05),
    high: partWayUp(temps, 0.95),
  };
}

/** How much of a region is past a temperature. */
const readIsotherm: Reader = (sensor, f) => {
  const out = taken();
  const { values, marks } = out;
  const thr = sensorParam(sensor, 'threshold');
  let total = 0;
  let past = 0;
  const runs: number[] = [];
  if (thr != null) {
    // (A spot's pixels come row by row, left to right: a counted pixel next to the last one on its row
    // lengthens that run.)
    let runY = -1;
    let runEnd = -1;
    const pixels = spotPixels(f, sensor);
    pixels((x, y, t) => {
      if (!valid(t)) return;
      total++;
      if (!(sensor.below ? t < thr : t > thr)) return;
      past++;
      if (y === runY && x === runEnd) runs[runs.length - 1]++;
      else runs.push(y, x, 1);
      runY = y;
      runEnd = x + 1;
    });
  }
  values.frac = total ? (100 * past) / total : NaN;
  values.area = total ? past : NaN;
  if (runs.length) marks.runs = runs;
  return out;
};

/**
 * The hottest (or coldest) place of a region, and where it is from the region's middle: its temperature
 * is the most extreme point's, its place the middle of the patch about that point (extremesOf).
 */
const readHotSpot: Reader = (sensor, f) => {
  const out = taken();
  const { values, marks } = out;
  const W = f.width;
  const H = f.height;
  const { max, min, hot, cold } = extremesOf(f, spotPixels(f, sensor));
  const place = sensor.below ? cold : hot;
  values.T = place ? (sensor.below ? min : max) : NaN;
  values.x = NaN;
  values.y = NaN;
  if (place) {
    const cx = ((sensor.x1 + sensor.x2) / 2) * W;
    const cy = ((sensor.y1 + sensor.y2) / 2) * H;
    values.x = place.x - cx;
    values.y = cy - place.y;
    marks.point = { x: place.x / W, y: place.y / H };
  }
  return out;
};

/** The temperature gradient across a spot, and the way heat runs down it. */
const readFlow: Reader = (sensor, f) => {
  const out = taken();
  const { values, marks } = out;
  // The plane through the pixels of the disc — or of the rectangle — about its centre: its two slopes
  // are the gradient. (Either is the same about its centre both ways, so a field that bends evenly
  // across it does not tilt the plane.)
  const plane = planeThrough(
    spotPixels(f, sensor),
    sensor.x1 * f.width,
    sensor.y1 * f.height,
  );
  values.mag = NaN;
  values.dir = NaN;
  out.gradient = NaN;
  if (plane) {
    const { gx, gy } = plane;
    const mag = Math.hypot(gx, gy);
    values.mag = mag;
    out.gradient = mag;
    // Heat runs DOWN the gradient: (−gx, −gy) on a picture whose y runs down, read as a protractor does.
    if (mag > 1e-6) {
      values.dir = ((Math.atan2(gy, -gx) * 180) / Math.PI + 360) % 360;
      marks.angle = values.dir;
    }
  }
  return out;
};

/** The slope of the temperatures along a path. */
const readGradient: Reader = (sensor, f) => {
  const out = taken();
  const { t, ds } = pathSamples(f, sensor);
  const { slope } = slopeOf(
    t.map((_, i) => i * ds),
    t,
    0,
    t.length - 1,
    3,
  );
  out.values.grad = slope;
  out.gradient = slope;
  return out;
};

/** Where along a path the temperature first crosses a set value. */
const readFront: Reader = (sensor, f) => {
  const out = taken();
  const path = pathSamples(f, sensor);
  const s = smooth(path.t);
  const at = crossingOf(s, sensorParam(sensor, 'threshold'));
  out.values.pos = at * path.ds;
  if (Number.isFinite(at)) out.marks.point = path.at(at);
  return out;
};

/** The width of a warm or cold spot a path crosses, at half its height. */
const readWidth: Reader = (sensor, f) => {
  const out = taken();
  const { values, marks } = out;
  const path = pathSamples(f, sensor);
  const s = smooth(path.t);
  const spot = spotOf(s);
  values.width = spot.wide ? (spot.right - spot.left) * path.ds : NaN;
  values.height = spot.height;
  values.peak = spot.peak;
  if (spot.wide) marks.span = [path.at(spot.left), path.at(spot.right)];
  return out;
};

/** Where along a path the temperature changes most steeply, and by how much. */
const readEdge: Reader = (sensor, f) => {
  const out = taken();
  const { values, marks } = out;
  const path = pathSamples(f, sensor);
  const s = smooth(smooth(path.t));
  const edge = edgeOf(s, path.ds);
  values.pos = edge.found ? edge.at * path.ds : NaN;
  values.step = edge.found ? edge.step : NaN;
  if (edge.found) marks.point = path.at(edge.at);
  return out;
};

/** Round a closed path: its hottest and coldest directions, their difference, and the mean round it. */
const readExtremes: Reader = (sensor, f) => {
  const out = taken();
  const { values, marks } = out;
  const path = pathSamples(f, sensor);
  const ring = roundTheRing(path);
  const { n, hot, cold } = ring;
  values.range = hot >= 0 ? ring.max - ring.min : NaN;
  values.hot = hot >= 0 ? (360 * hot) / n : NaN;
  values.mean = mean(ring.raw);
  values.max = hot >= 0 ? ring.max : NaN;
  values.min = hot >= 0 ? ring.min : NaN;
  if (hot >= 0) {
    marks.angle = values.hot;
    marks.point = path.at(hot);
    if (cold !== hot) marks.cold = path.at(cold);
  }
  return out;
};

/** Each probe against the reference, on the probe's own channel — and the reference's own reading. */
const readDifference: Reader = (sensor, f) => {
  const out = taken();
  const probes = sensorProbes(sensor);
  const ref = readProbe(f, probes[REFERENCE_PROBE]);
  out.values.T = ref;
  probes.forEach((p, i) => {
    if (i !== REFERENCE_PROBE)
      out.values[probeChannelKey(i)] = readProbe(f, p) - ref;
  });
  return out;
};

/** The emissivity of the place B stands on, from a reference of known emissivity at A. */
const readEmissivity: Reader = (sensor, f) => {
  const out = taken();
  // Broadband: what the camera takes in from a surface is ε·T⁴ of its own and (1 − ε)·T⁴ of the room's.
  // The camera wrote each reading as if the surface had the emissivity it was set to; undo that, find
  // the real temperature from the reference, and ask what emissivity makes B that warm too.
  const ta = probe(f, sensor.x1 * f.width, sensor.y1 * f.height) + KELVIN;
  const tb = probe(f, sensor.x2 * f.width, sensor.y2 * f.height) + KELVIN;
  const cam = sensorParam(sensor, 'cameraEmissivity') ?? 0.95;
  const ref = sensorParam(sensor, 'refEmissivity') ?? 0.95;
  const room = ((sensorParam(sensor, 'ambient') ?? 22) + KELVIN) ** 4;
  const seenA = cam * ta ** 4 + (1 - cam) * room;
  const seenB = cam * tb ** 4 + (1 - cam) * room;
  const real = (seenA - (1 - ref) * room) / ref;
  // With the object within a few degrees of the room there is nothing to tell emission from reflection.
  const contrast = Math.abs(
    Math.sqrt(Math.sqrt(Math.max(0, real))) - Math.sqrt(Math.sqrt(room)),
  );
  out.values.eps =
    contrast >= 3 ? clamp((seenB - room) / (real - room), 0, 1.5) : NaN;
  return out;
};

const READINGS: Record<SensorReadingKind, Reader> = {
  thermometer: readThermometer,
  temperature: readTemperature,
  distribution: readDistribution,
  isotherm: readIsotherm,
  hotSpot: readHotSpot,
  flow: readFlow,
  gradient: readGradient,
  front: readFront,
  edge: readEdge,
  width: readWidth,
  extremes: readExtremes,
  difference: readDifference,
  emissivity: readEmissivity,
  // (A length scale reads no temperature.)
  none: taken,
};

// ---- What is laid over a reading: the conversions -------------------------------------------------------
// A physical law, with the numbers the sensor was set up with. It adds its values to one frame's reading
// (`frame`), or is the factor that a reading derived over time is multiplied by (`factor`: a channel
// whose `derive` says `converted`).

interface Conversion {
  frame?: (
    sensor: VirtualSensor,
    reading: Taken,
    cal: SensorCalibration,
  ) => void;
  factor?: (sensor: VirtualSensor) => number;
}

const CONVERSIONS: Record<ConversionKind, Conversion> = {
  /** Fourier's law: q = k·|∇T|, in W/m² once the picture has a length scale. */
  conduction: {
    frame(sensor, reading, cal) {
      const k = sensorParam(sensor, 'k');
      reading.values.q =
        k != null ? k * Math.abs(perMetre(reading.gradient ?? NaN, cal)) : NaN;
    },
  },
  /** What a surface gives off: q = εσ(T⁴ − T₀⁴) + h(T − T₀), and over its area, P. */
  heatLoss: {
    frame(sensor, reading, cal) {
      const t = reading.mean ?? NaN;
      const eps = sensorParam(sensor, 'emissivity') ?? 0.95;
      const t0 = sensorParam(sensor, 'ambient') ?? 22;
      const h = sensorParam(sensor, 'h') ?? 10;
      const q =
        eps * SIGMA * ((t + KELVIN) ** 4 - (t0 + KELVIN) ** 4) + h * (t - t0);
      reading.values.q = q;
      reading.values.P = cal.cmPerPx
        ? q * (reading.pixels ?? 0) * (cal.cmPerPx / 100) ** 2
        : NaN;
    },
  },
  /** What a mass takes in: Q = m·c·ΔT, P = m·c·dT/dt — the heat capacity m·c, J/K. */
  calorimeter: {
    factor: sensor =>
      (sensorParam(sensor, 'massG') ?? 100) *
      (sensorParam(sensor, 'specificHeat') ?? 4.18),
  },
};

/**
 * What a sensor reads in one frame: every channel that one frame can give, and where on the picture the
 * reading was found. A channel with nothing to read is NaN, never a guess. The kind's reading
 * (READINGS), then the law laid over it (CONVERSIONS), as SENSOR_SPECS says of the kind.
 */
export function readSensor(
  sensor: VirtualSensor,
  f: SensorFrame,
  cal: SensorCalibration = NO_SCALE,
): SensorReading {
  const spec = SENSOR_SPECS[sensor.kind];
  const reading = READINGS[spec.reading](sensor, f);
  if (spec.conversion)
    CONVERSIONS[spec.conversion].frame?.(sensor, reading, cal);
  return { values: reading.values, marks: reading.marks };
}

/** Centimetres per frame pixel, from the picture's first scale bar; null without one. */
export function scaleOf(
  sensors: readonly VirtualSensor[],
  width: number,
  height: number,
): SensorCalibration {
  const bar = sensors.find(s => s.kind === 'scale');
  if (!bar) return { cmPerPx: null };
  const px = sensorLengthPx(bar, width, height);
  const cm = sensorParam(bar, 'lengthCm');
  return { cmPerPx: px > 0 && cm != null && cm > 0 ? cm / px : null };
}

// ---- Over time ----------------------------------------------------------------------------------------

/** The slope of v against t at index i: least squares over the samples within `half` of it. */
function rateAt(t: number[], v: number[], i: number, half = 2): number {
  return slopeOf(t, v, i - half, i + half, 3).slope;
}

/**
 * A channel made of others over a run of frames, as its `derive` says: `series` holds the channels one
 * frame gives, by key, each as long as `times`.
 */
function derived(
  d: ChannelDerive,
  times: number[],
  series: Record<string, number[]>,
  factor: number | null,
): number[] {
  const none = times.map(() => NaN);
  const inputs = (Array.isArray(d.of) ? d.of : [d.of]).map(
    key => series[key] ?? none,
  );
  const scaled = (v: number) => (factor == null ? v : factor * v);
  if (d.op === 'sinceStart') {
    const v = inputs[0];
    const first = v.find(x => Number.isFinite(x));
    return v.map(x => (first == null ? NaN : scaled(x - first)));
  }
  const rates = inputs.map(v => v.map((_, i) => rateAt(times, v, i)));
  // One reading's rate keeps its sign; several are the parts of one motion, and its speed has none.
  if (rates.length === 1) return rates[0].map(scaled);
  return times.map((_, i) => scaled(Math.hypot(...rates.map(r => r[i]))));
}

/**
 * Every channel of a sensor over a run of frames: `times` in seconds, `readings` what readSensor gave at
 * each. The channels one frame gives are copied out; the `time` ones — a rate, a speed, an energy — are
 * made of them here, each as its `derive` says. Each array is as long as `times`, NaN where there is no
 * reading.
 */
export function sensorSeries(
  sensor: VirtualSensor,
  times: number[],
  readings: SensorReading[],
): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  const column = (key: string) =>
    readings.map(r => (Number.isFinite(r.values[key]) ? r.values[key] : NaN));
  const channels = sensorChannels(sensor);
  for (const c of channels) if (!c.time) out[c.key] = column(c.key);
  const { conversion } = SENSOR_SPECS[sensor.kind];
  const factor =
    (conversion && CONVERSIONS[conversion].factor?.(sensor)) ?? null;
  for (const c of channels)
    if (c.time && c.derive)
      out[c.key] = derived(
        c.derive,
        times,
        out,
        c.derive.converted ? factor : null,
      );
  return out;
}

// ---- As shown -----------------------------------------------------------------------------------------

/** A reading as it is written: the number, and the unit after it. */
export interface ShownValue {
  value: number;
  unit: string;
}

/**
 * A channel's reading in the units it is shown in: centimetres where the picture has a scale and pixels
 * where it has none, Fahrenheit where the page is set to it (a difference, a rate and a gradient are then
 * in Fahrenheit degrees too). What comes in is as readSensor and sensorSeries give it.
 */
export function shownValue(
  quantity: Quantity,
  value: number,
  cal: SensorCalibration,
  fahrenheit = false,
): ShownValue {
  const deg = fahrenheit ? '°F' : '°C';
  const k = fahrenheit ? 1.8 : 1;
  const cm = cal.cmPerPx;
  switch (quantity) {
    case 'temp':
      return { value: fahrenheit ? value * 1.8 + 32 : value, unit: deg };
    case 'dtemp':
      return { value: value * k, unit: deg };
    case 'rate':
      return { value: value * k, unit: `${deg}/s` };
    case 'grad':
      return cm
        ? { value: (value * k) / cm, unit: `${deg}/cm` }
        : { value: value * k, unit: `${deg}/px` };
    case 'len':
      return cm ? { value: value * cm, unit: 'cm' } : { value, unit: 'px' };
    case 'speed':
      return cm ? { value: value * cm, unit: 'cm/s' } : { value, unit: 'px/s' };
    case 'area':
      return cm
        ? { value: value * cm * cm, unit: 'cm²' }
        : { value, unit: 'px²' };
    case 'angle':
      return { value, unit: '°' };
    case 'percent':
      return { value, unit: '%' };
    case 'flux':
      return { value, unit: 'W/m²' };
    case 'power':
      return { value, unit: 'W' };
    case 'energy':
      return { value, unit: 'J' };
    default:
      return { value, unit: '' };
  }
}

/** How many decimals a quantity is written with: a temperature to a tenth, the rest to about three figures. */
export function sensorDecimals(quantity: Quantity, value: number): number {
  if (quantity === 'temp' || quantity === 'dtemp') return 1;
  if (quantity === 'angle') return 0;
  if (quantity === 'ratio') return 2;
  const a = Math.abs(value);
  return a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3;
}

/**
 * A channel's reading written out — "+3.2 °C", "0.84 °C/cm", "37 %" — or "—" where there is none. `unit:
 * false` leaves the unit off (a table's cell under a heading that has it).
 */
export function formatSensorValue(
  channel: Pick<SensorChannel, 'quantity' | 'signed'>,
  value: number,
  cal: SensorCalibration,
  fahrenheit = false,
  unit = true,
): string {
  if (!Number.isFinite(value)) return '—';
  const shown = shownValue(channel.quantity, value, cal, fahrenheit);
  const text = shown.value.toFixed(
    sensorDecimals(channel.quantity, shown.value),
  );
  const sign =
    channel.signed && shown.value > 0 && Number(text) !== 0 ? '+' : '';
  // A degree sign and a percent sit against the number; every other unit after a space.
  const gap = shown.unit === '°' || !shown.unit ? '' : ' ';
  return unit ? `${sign}${text}${gap}${shown.unit}` : `${sign}${text}`;
}
