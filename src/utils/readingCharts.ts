// The readings that are charts of their own.
//
// Every reading an instrument takes that is not a temperature — a thermometer's σ and ΔT₉₀, a differential
// thermometer's differences, a thermoruler's dT/dx, a heat flow arrow's |∇T| and q, a front's x and v, an
// isotherm's area … — is drawn against time on a chart of its own, with a chip in the Charts tab's row
// (user, 2026-12-20: "不需要再显示小图表了，所有图表的标签都放到最上方，按照整个大图的方式显示"; until then each
// was a small strip under T(t), in its sensor's own row). One chart for each reading — its symbol and the
// quantity it is — with a curve for every instrument that takes it, whichever store that is kept in. The
// temperatures are T(t)'s own curves, and a thermometer's dT/dt is the dT/dt chart's.
//
// Which of these charts there are is told by what is on the frame, so they are not graph options: the ones
// that are on are kept by key on the experiment (ChartSettings.readings). What is said here is which
// charts there are and what each draws; reading the frames is the chart's (charts/readingPlot.tsx).

import { ProfileLine, Thermometer } from '../types';
import { INSTRUMENT_SPECS } from '../measure/core/instruments';
import type { InstrumentKind, InstrumentStore } from '../measure/core/instruments';
import { SENSOR_SPECS, listedKind, sensorChannels } from '../measure/core/virtualSensors';
import type { Quantity, SensorChannel, VirtualSensor } from '../measure/core/virtualSensors';
import { seriesColor } from './constants';
import { arcOf, flowOf, lineColor, lineLabel } from './lineProfile';
import { conductivityOf, isStraightRuler } from './lineReadings';
import { thermometerSensor } from './thermometerSpot';

/** How fast a thermometer's temperature changes: the reading the dT/dt chart draws, for all of them. */
const THERMOMETER_RATE = 'rate';

/** Where one curve's numbers come from: a sensor's channel (a thermometer read as a sensor too), or a line's. */
export type ReadingSource =
  | { of: 'sensor'; sensor: VirtualSensor; channel: SensorChannel }
  | { of: 'line'; line: ProfileLine; channel: SensorChannel };

/** One instrument's reading on a chart: one curve. */
export interface ReadingMember {
  /** The instrument it is a reading of: where it is kept, and its id there. */
  store: InstrumentStore;
  owner: string;
  /**
   * What kind of instrument that is, as the chart's Show menu lists the kinds (an edge sensor under the
   * front sensor it is a way of working of).
   */
  kind: InstrumentKind;
  /** The reading's own symbol on that instrument: "B−A", "ΔT". */
  symbol: string;
  /** Its column in the chart's rows. */
  id: string;
  /** The instrument's label, and the color it draws in. */
  name: string;
  color: string;
  /** Its place among the instrument's curves on this chart (a differential thermometer's probes): 0 = the first. */
  nth: number;
  source: ReadingSource;
}

/** One reading, of every instrument that takes it. */
export interface ReadingChart {
  /** What tells two charts apart, and what the experiment keeps of the ones that are on. */
  key: string;
  /** The reading's symbol, and the quantity it is — which says the unit it is written in. */
  label: string;
  quantity: Quantity;
  /** "Standard deviation (unevenness)". */
  name: string;
  /** Which of two readings of one symbol it is — an angle is the way heat flows, or where the hottest point is. */
  sub?: string;
  members: ReadingMember[];
}

const FLOW_ANGLE = 'heat flow';
const HOT_ANGLE = 'hottest point';

/** A chart's key: its reading's symbol and quantity (and which of two, where one symbol is two readings). */
export const readingChartKey = (label: string, quantity: Quantity, sub?: string) =>
  sub ? `${label}|${quantity}|${sub}` : `${label}|${quantity}`;

/** What is on the frame, store by store, as the page holds it (the sensors read through cleanSensors). */
export interface FrameInstruments {
  /** In the order of the experiment's thermometersId. */
  thermometers: readonly Thermometer[];
  profileLines: readonly ProfileLine[];
  sensors: readonly VirtualSensor[];
}

const channelOf = (kind: 'ruler' | 'protractor' | 'heatFlow', key: string): SensorChannel =>
  INSTRUMENT_SPECS[kind].channels.find((c) => c.key === key)!;

/**
 * The charts there are for what is on the frame, in the order their chips stand: the thermometers'
 * readings, then the sensors', then the lines'. `hasScale`: the picture carries a length scale — a heat
 * flow arrow has a q only with one (and with a conductivity of its own).
 */
export function readingCharts(frame: FrameInstruments, hasScale: boolean): ReadingChart[] {
  const charts = new Map<string, ReadingChart>();
  const put = (label: string, quantity: Quantity, name: string, member: Omit<ReadingMember, 'nth'>, sub?: string) => {
    const key = readingChartKey(label, quantity, sub);
    const chart = charts.get(key) ?? { key, label, quantity, name, ...(sub ? { sub } : {}), members: [] };
    const nth = chart.members.filter((m) => m.store === member.store && m.owner === member.owner).length;
    chart.members.push({ ...member, nth });
    charts.set(key, chart);
  };

  const ofSensor = (sensor: VirtualSensor, store: 'thermometers' | 'sensors', name: string, color: string) => {
    const thermometer = store === 'thermometers';
    for (const channel of sensorChannels(sensor)) {
      if (channel.quantity === 'temp') continue;
      if (thermometer && channel.key === THERMOMETER_RATE) continue;
      // Every difference of temperatures between two places is one chart, ΔT (user, 2026-12-20: "把所有点
      // 合到一个图", "ΔT可以和差分混进一张图"): a differential thermometer's probes — B−A, C−A … — and a
      // ring's hottest − coldest, with a thermoprotractor's and a heat flow arrow's drop (below). Which
      // kinds of instrument it draws is picked in the chart's own menu.
      const probe = !!SENSOR_SPECS[sensor.kind].probes && channel.quantity === 'dtemp';
      const ringRange = sensor.kind === 'ring' && channel.key === 'range';
      const difference = probe || ringRange;
      put(
        difference ? 'ΔT' : channel.label,
        channel.quantity,
        difference ? 'Temperature difference' : channel.name,
        {
          store,
          owner: sensor.id,
          kind: thermometer ? 'thermometer' : listedKind(sensor.kind),
          symbol: channel.label,
          id: `${sensor.id}:${channel.key}`,
          name,
          color,
          source: { of: 'sensor', sensor, channel },
        },
        channel.quantity !== 'angle'
          ? undefined
          : sensor.kind === 'flux'
            ? FLOW_ANGLE
            : sensor.kind === 'ring'
              ? HOT_ANGLE
              : undefined,
      );
    }
  };

  frame.thermometers.forEach((t, place) => {
    const sensor = thermometerSensor(t, place);
    ofSensor(sensor, 'thermometers', sensor.name!, seriesColor(sensor, place));
  });
  frame.sensors.forEach((sensor, place) =>
    ofSensor(sensor, 'sensors', sensor.name?.trim() || `S${place + 1}`, seriesColor(sensor, place)),
  );

  frame.profileLines.forEach((line, place) => {
    const arc = arcOf(line);
    const flow = flowOf(line);
    const kind = arc ? 'protractor' : flow ? 'heatFlow' : 'ruler';
    const of = (key: string, as?: { label: string; name: string }, sub?: string) => {
      const channel = channelOf(kind, key);
      put(
        as?.label ?? channel.label,
        channel.quantity,
        as?.name ?? channel.name,
        {
          store: 'profileLines',
          owner: line.id,
          kind,
          symbol: channel.label,
          id: `${line.id}:${key}`,
          name: lineLabel(line, place),
          color: lineColor(line, place),
          source: { of: 'line', line, channel },
        },
        sub,
      );
    };
    const DIFFERENCE = { label: 'ΔT', name: 'Temperature difference' };
    if (arc) {
      of('range', DIFFERENCE);
      of('hot', { label: 'θ', name: 'Direction of the hottest point' }, HOT_ANGLE);
    } else if (flow) {
      of('drop', DIFFERENCE);
      of('dir', undefined, FLOW_ANGLE);
      of('grad');
      if (conductivityOf(line) != null && hasScale) of('q');
    } else if (isStraightRuler(line)) {
      of('grad');
    }
  });
  return [...charts.values()];
}

/** The kinds of instrument a chart draws curves of, in the order they first stand in it. */
export const kindsOn = (chart: ReadingChart): InstrumentKind[] => [...new Set(chart.members.map((m) => m.kind))];

/** A chart's members without the kinds its Show menu has unticked (ChartSettings.readingsHidden). */
export const shownMembers = (
  chart: ReadingChart,
  hidden: readonly { chart: string; kind: string }[] | undefined,
): ReadingMember[] =>
  hidden?.length
    ? chart.members.filter((m) => !hidden.some((h) => h.chart === chart.key && h.kind === m.kind))
    : chart.members;
